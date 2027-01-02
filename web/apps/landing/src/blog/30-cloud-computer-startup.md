**SEO 标题**：第一次打开云电脑，和第二次有什么不同 | dokod

**核心关键词**：预热池、云电脑和工作台的性能、dokod

**Meta 描述**：第一次建机靠预热池省去创建等待，再次回到项目靠系统盘与数据盘分离保住未提交代码和依赖。

# 第一次打开云电脑，和第二次有什么不同

假设我们要做一个在线的编程 Agent。小明发来一个仓库地址，说「把这个网站跑起来，首页导航改两版给我看看」，Agent 就去干活。

Agent 干活得有一台电脑。它会在上面跑这几条命令：

```text
git clone 小明的仓库地址 site
cd site
npm install
npm run dev
```

那么这台电脑从哪来？第二天小明回来的时候，它又在哪？我们从最简单的办法开始，一步一步来看。

## 来一个人，建一台电脑

小明要用，就向云平台要一台 Linux 虚拟机。写成代码只有一行：

```text
async function getComputer(user) {
  return await createComputer(user);
}
```

功能上没有问题，问题是慢。我们做 dokod 时接过一家云平台，当时量过一次，从发出请求到机器能干活用了 91 秒，其中 83 秒花在平台建机器上。而且时间不稳定，同一个镜像，后来再建，平台那一段又只要不到 3 秒。

运气不好的话，小明第一次打开，就得对着「正在准备」等一分半。这时候网站的代码还没开始下载。

## 提前建好一台

既然建机器慢，那就在小明来之前先建好：

```text
const spare = await createComputer();
```

小明一来，直接把 spare 给他。这样确实快了，但是又多了两个问题。

第一个问题是只有一台，同时来三个人，后面两个还是要等。这个好办，多备几台，放进一个数组。

第二个问题是费钱。机器没人用也一直开着，CPU 和内存都在计费，备十台就是十台空转。好在虚拟机可以休眠，我们用的平台在休眠期间只收磁盘的钱。所以机器建好以后马上让它睡，有人来领再叫醒。

```text
const pool = []; // 里面的机器都是建好以后就休眠的

async function getComputer(user) {
  const computer = pool.shift();
  if (!computer) return await createComputer(user); // 池子空了，只好现建

  refill(); // 领走一台，后台再补一台
  await computer.resume();
  return computer;
}
```

这就是预热池。

它能省掉的只有建机器这一段，git clone 和 npm install 还是要等，因为我们不知道下一个来的人要跑哪个仓库。就像食堂可以提前把米饭盛好，菜得等你来了再点。

如果事先就知道是哪个仓库，当然可以多备一步。GitHub Codespaces 的[预构建](https://docs.github.com/en/codespaces/prebuilding-your-codespaces/about-github-codespaces-prebuilds)就是这么做的，它按仓库和分支提前下载代码、装好依赖，存成一份快照，代价是要占用 Actions 用量和存储空间。一个团队天天改同一个仓库，这样很划算。dokod 的新用户进来时，往往连仓库都还没选，所以我们只备空机器。

## 最后一台给谁

再来看上面的 pool.shift()。在一个进程里它没什么毛病，每次拿走的都是不同的机器。但是线上的服务不止一个进程，池子得放到数据库里。

这时候小明和小红同时点了创建，池子里刚好只剩一台。两边都去查，都看到它空着，就都把它领走了。结果两个人用上了同一台电脑。

所以「从池子里拿走」和「记到小明名下」必须放在同一个数据库事务里，要么都成功，要么都不算。

```text
await db.transaction(async (tx) => {
  const taken = await tx.removeFromPool(computer.id);
  if (!taken) throw new AlreadyTaken(); // 被别人抢先了
  await tx.assign(computer.id, user.id);
});
```

小红没抢到，就换一台再试。池子里没有了，就现建一台。

还有一种情况比没抢到更麻烦。数据库已经把机器记到小明名下了，但是回复在半路上丢了，我们的程序只等到一个超时。这台机器到底分出去没有？

当成失败，再给小明建一台，那前一台就可能挂在小明名下，没人用，还一直计费。当成成功，万一事务其实没提交，机器还在池子里，很快又会被别人领走。

猜哪边都不对，那就回头查一次数据库，看这台机器现在记在谁名下。是小明，就接着往下走。查不清楚，就先报错，不去动它。

## 第二天，小明回来了

到这里，第一次打开的问题解决得差不多了。小明拿到了机器，Agent 把网站跑在 3000 端口，改出两版首页导航，都还没有提交。小明说明天再挑，关掉了网页。

第二天小明回来，我们还能从池子里拿一台给他吗？

不能。池子里的机器准备得再快，也是空的，两版导航在昨天那台上。第一次给哪台都行，第二次只能给原来那台。

所以机器一旦分出去，就不再回池子。没人用的时候让它休眠，人回来了再叫醒。

休眠能保住磁盘上的东西，包括下载好的代码、装好的 node_modules 和没提交的改动。npm run dev 就不一定了，它是一个进程，活在内存里。有的平台会把内存也一起冻住，但是不保证每次都能原样恢复。所以小明再点昨天的预览地址，很可能打不开。

这时候不用让 Agent 从头再来一遍，先看三样东西：

```text
git status --short         # 两版导航还在不在
ls -d node_modules         # 依赖还在不在
ss -ltn 'sport = :3000'    # 网站还在不在跑
```

如果前两样都在，只是 3000 端口没有程序在听，重新执行一次 npm run dev 就行了。最慢的下载和安装都不用再等。

## 系统要升级了

看起来已经够用了。但是过了三个月，我们想给机器换一个新系统，预装的 Node 和浏览器都要升级。

现在系统和小明的文件混在同一块盘上。整块换掉，小明的代码就没了。不换，就得一个一个文件去认，哪些是系统自带的，哪些是小明改过的，很难不漏。

那就分成两块盘。系统放一块，要升级就整块换掉。小明的文件放另一块，换系统的时候不去碰它。

<figure class="b-diagram">
<a href="/landing/blog-figures/cloud-computer-startup.jpg" target="_blank" rel="noopener noreferrer">
<svg viewBox="558 0 1444 725" role="img" aria-label="系统盘可以整体替换，数据盘保留个人配置、下载缓存、代码和依赖">
  <image href="/landing/blog-figures/cloud-computer-startup.jpg" width="2560" height="2560"/>
</svg>
</a>
</figure>

其实我们自己分出数据盘，最先碰到的还不是升级。去年 11 月我们接一家新的云平台，把程序放上去试，负责读写工作目录的那个服务起不来，日志里有这么一句：

```text
does not support persistent handles: operation not supported
```

这个服务需要给每个文件记一个固定的编号，方便以后再找到它。而那台机器的系统盘用的是 overlay，一种把可写层叠在只读镜像上面的文件系统，给不出这种编号。平台另外还给了一块 ext4 格式的盘，我们把 /workspace、/tmp 和 /home 挪到那块盘上，服务就起来了。

平台的文档里还写着，更新系统镜像时系统盘会被重置，只有那块盘上的东西会留下来。这样一来，升级时用户的文件放哪，也有了答案。

## 把目录搬到数据盘上

假设数据盘挂在 /data，我们想让 /home 里的东西实际存到 /data/home。Linux 有现成的命令：

```text
mkdir -p /data/home
mount --bind /data/home /home
```

程序照样读写 /home，文件都落在了数据盘上。

但是新的数据盘是空的。系统镜像在 /home 里本来放了一些初始配置，被这个空目录一盖，全都看不见了。所以要先拷过去，再挂载：

```text
cp -a /home/. /data/home
mount --bind /data/home /home
```

第一次开机没有问题。第二次开机，又拷了一遍，小明昨天改过的 .bashrc 被初始版本盖掉了。那就加一个判断，已经有了就不拷：

```text
if [ ! -e /data/home ]; then
  cp -a /home/. /data/home
fi
mount --bind /data/home /home
```

看起来不错，我们的第一版也是这个思路。再仔细看看，这段代码还有什么不妥。

如果第一次开机拷到一半，机器重启了呢？这时候 /data/home 已经建出来了，里面只有一半文件。下次开机一看，目录在，跳过。小明就一直用着这半套文件，而且不会有任何报错。

毛病出在判断条件上。我们想知道的是「有没有拷完」，查的却是「目录在不在」。改起来也不难，先拷到一个临时的名字下面，全部拷完再改名：

```text
if [ ! -e /data/home ]; then
  rm -rf /data/home.partial
  cp -a /home/. /data/home.partial
  mv /data/home.partial /data/home
fi
mount --bind /data/home /home
```

现在拷到一半被打断，留下的只是 home.partial，下次开机删掉重来。能看到 /data/home，就说明上次已经拷完了。有些浏览器下载文件时先存成 .part，下载完再改名，也是这个道理。

我们的脚本在合进主干之前改成了这样。它防的是拷到一半被打断，突然断电是另一回事，刚拷完的文件可能还没真正写进磁盘，这里就不展开了。

最后还有一个前提，/data 得真的挂上了。如果数据盘没挂上，/data 只是系统盘里的一个普通目录，上面的脚本照样跑得很顺利，小明也照样能写代码。等下次数据盘正常挂上，今天写的东西就看不见了。所以脚本开头还要加一行：

```text
mountpoint -q /data || exit 1
```

没挂上就停在这里。机器起不来，马上就会有人发现。代码写错了盘，要等到下一次开机才会发现。

## 换完系统，还剩下什么

现在给小明的电脑换一次系统盘，再来看看各样东西还在不在：

| 东西 | 放在哪 | 换系统以后 |
|---|---|---|
| 代码和两版导航 | 数据盘 | 还在 |
| node_modules | 数据盘 | 还在。Node 换了大版本的话，可能要跑一次 npm rebuild |
| 小明改过的 .bashrc | 数据盘 | 还在 |
| 用 apt 装的软件 | 系统盘 | 要重装 |
| 正在跑的网站 | 内存 | 要重新启动 |

apt 那一行是分两块盘的代价。其他产品也有类似的界线，比如 Codespaces 重建容器时，[/workspaces 以外的改动也会被清掉](https://docs.github.com/en/codespaces/about-codespaces/understanding-the-codespace-lifecycle)。所以装在系统里的东西，最好把安装命令写成脚本放进仓库，换了系统再跑一遍。

另外，数据盘不是备份。云电脑删掉的时候，数据盘会跟着一起删。小明挑好了用哪一版导航，还是早点提交，推到远程仓库去。
