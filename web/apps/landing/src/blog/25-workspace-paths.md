**SEO 标题**：同一个路径，两台电脑上的两个文件 | dokod

**核心关键词**：路径隔离、多 Agent 并行与资源调度、dokod

**Meta 描述**：同一个绝对路径，一条对话读到 red，另一条读到 blue。命令读对了，编辑工具为什么还要再试一次？

# 同一个路径，两台电脑上的两个文件

甲、乙两台 Linux 电脑上各有一份项目。我们故意在两边放一个同名的文件，里面各写一个单词。

```text
甲    /workspace/demo/version.txt    red
乙    /workspace/demo/version.txt    blue
```

在甲上开两条 Codex 对话。一条查甲的项目，一条查乙的项目。分别问一句，「打开 /workspace/demo/version.txt，里面写的是什么？」

我们希望坐在同一台电脑上的两个程序，照着同一个文件名，读出两个不同的答案。

## 给乙换个名字

先把乙的目录接到甲上。为了不跟甲自己的项目打架，另找个地方挂起来。比如叫 `/remote/blue`。告诉第二个 Codex，以后去 `/remote/blue/demo` 找就行。

现在到乙上跑一遍构建。编译器说

```text
/workspace/demo/src/order.ts:18    少了一个右括号
```

把文件名抄下来交给编辑工具，它会打开哪一个 order.ts？

要是甲的项目里没有这个文件，报个错，我们倒能想起来该换个路径。麻烦在于两边的文件都在，连前十七行都一样。

换成相对路径会好些。第二个程序先走到 `/remote/blue/demo`，报告只给它 `src/order.ts`。它从脚底下出发，先找 src，再找 order.ts，正好是乙的。

可把刚才那行开头的斜杠放回来呢？在 Linux 里，[路径的头一个字符](https://man7.org/linux/man-pages/man7/path_resolution.7.html)有点像一句吩咐。开头一个斜杠，先回根目录。程序刚刚走了多远都不作数。再往下第一站是 `workspace`，刚才辛辛苦苦走到的 `remote/blue` 一次也不会经过。

当然可以在每次报错的时候替它改一遍路径。接下来测试报告里也有路径。源文件里恰好有一段测试数据，里面也写着 `/workspace`。这一处到底改不改呢？

不改文字，把 `workspace` 做成一个软链接。轮到甲，指向红的。轮到乙，指向蓝的。只用一台 Linux 电脑就能试。找个空目录，让两个小目录分别充当两台电脑。

```text
mkdir -p red/demo blue/demo
echo red > red/demo/version.txt
echo blue > blue/demo/version.txt
ln -s red active
cd active/demo
cat version.txt
(cd ../.. && ln -sfn blue active)
cat version.txt
cat ../../active/demo/version.txt
```

按顺序读到的是

```text
red
red
blue
```

中间一对括号里做的事，好比乙从旁边伸过手来，把牌子换了一块。第二次读，甲一直待在原来的目录里，牌子换了也不妨碍它。第三次，甲把路又走了一遍，这回看见的是新牌子。连一个程序前后读两次都可能走到两个地方，更不用说两个人同时改这块牌子了。

软链接本身没什么不好。要是两个程序各自都有一个叫 `active` 的入口，谁也碰不着另一个的，那就好了。

## 让它照原样打开

Linux 可以把一个目录挂到另一个位置。我们把乙在甲上的入口挂到 `/workspace`。现在第二个 Codex 拿着编译器给的地址去找，刚好找到乙的文件。

用过 Docker 的话，这一步很眼熟。假如两份代码都在运行 Docker 的主机上，路径分别是 `/data/red` 和 `/data/blue`。我们可以各开一个容器，把下面两行分别交给它们，作 [bind mount](https://docs.docker.com/engine/storage/bind-mounts/) 的参数。

```text
--mount type=bind,src=/data/red,dst=/workspace,readonly
--mount type=bind,src=/data/blue,dst=/workspace,readonly
```

这时两边进去敲的都是 `cat /workspace/demo/version.txt`。一个念 red，一个念 blue。还可以顺手让它们用同一版编译器。这里只演示读，加了只读选项。要让编辑工具写，光读对还不够。

有台电脑在远处呢？这里的 `src` 得是运行容器那台主机找得到的目录。在启动命令里把远处那台电脑上的路径照抄一遍，不会自己把文件送过来。我们开头说的「先把乙的目录接到甲上」，这一步仍然少不了。

第一个 Codex 呢？如果大家用的是同一份挂载表，它刚才还读到 red，现在再读一遍，成了 blue。

我们想改的只是第二个程序查目录时用的那张表。[Linux 的挂载命名空间](https://man7.org/linux/man-pages/man7/mount_namespaces.7.html)正好可以做这件事。先让两边各有一份挂载视图，在第二份里单独安排好乙的入口，挂载变动也不往第一份传播。

再想一个省事的办法。既然开头那个斜杠老把我们带回去，用 [chroot](https://man7.org/linux/man-pages/man2/chroot.2.html) 给第二个程序换个根，从根上就把两边分开。这样一来，要找 `/workspace`，的确可以只找到乙的。可它要找 `/bin/sh`，又从哪里找？执行工具要用的程序、动态库也得在新根下面备妥。我们想沿用甲上装好的工具，只换掉其中几个目录。

[挂载命名空间](https://man7.org/linux/man-pages/man7/mount_namespaces.7.html)正好允许分开看这些目录。还有一句容易漏掉，复制出两份视图，里面原有的挂载可能仍会把后来的变动传到另一份里。拿两种颜色来试，头一遍各自读对还不算完。等乙接上，再让甲读一遍，才查得出甲那份表有没有跟着动。

<figure class="b-diagram">
<a href="/landing/blog-figures/workspace-paths.jpg" target="_blank" rel="noopener noreferrer">
<svg viewBox="826 0 908 794" role="img" aria-label="两个 Codex 读取相同路径，一个访问本机的 red，另一个访问远端的 blue">
  <image href="/landing/blog-figures/workspace-paths.jpg" width="2560" height="2560"/>
</svg>
</a>
</figure>

这样做以后，第二个程序去打开 `/workspace/demo/version.txt`，操作系统按第二份表找。它再起一个子程序，子程序通常也沿用这份表。我们不用挨个去教编辑器和它叫起来的程序，碰到什么字符串要换成什么。

还有个容易漏掉的地方。为了接入乙，甲上原本就有个入口。查甲的程序要是一路往上找，再从大目录往下搜，可能把乙的那一份也搜一遍。我们在 dokod 里给本机任务准备视图时，会用一个空的只读目录盖住这类入口。后台服务还得用它，当然不能真删掉。

## 一条 cat 命令证明了什么

现在请第二个 Codex 跑一行命令。

```text
cat /workspace/demo/version.txt
```

它回答 blue。能收工吗？

我们可以把前面那套目录映射全拿掉，只留下跨电脑执行命令的功能。这条命令会送到乙，乙自己的 cat 当然读出 blue。甲上的编辑工具哪怕一直读的是 red，这个试验也照样通过。

所以再请它做一件事。「这次别跑命令。用你自己的文件工具打开同一个路径，念一遍。」

可以先把预期写下来。左边是让它把命令送到干活那台电脑执行。右边不许借道命令行。

```text
                     命令读        文件工具读
留在甲的对话          red            red
去乙干活的对话        blue           blue
```

第二行要是读到 blue、red，先别去重装乙的编译器。命令已经替我们证明乙的文件在那里。去看甲上替第二条对话开文件的那个进程，它打开文件时，看的是哪份目录。

接着在专门准备的试验目录里，把箭头倒过来。用第二条对话的文件工具新建 `only-blue.txt`，请两头各列一遍目录。乙能看见，甲看不见，才是我们想要的。假如颜色都读对，写的时候却说只读，回头看看刚才举例时最后加的那个选项。

还可以把题目倒过来。让乙的构建脚本把一行字写进 `/tmp/types.log`，再让文件工具打开它。只顾着映射项目目录，这一关就过不了。日志在乙的临时目录里，工具找的却是甲的临时目录。

我们有一段 Linux 测试，专门给不同的临时目录放上记号。选中其中一个，真的挂上去，从 `/tmp` 读一次，再新写一个文件。最后跳出这份视图，到外面看看文件究竟落到了哪儿。这个试验用本地目录扮演远端，网络再好再坏都不影响它。

这也解释了为什么不能把乙的项目目录接过来，就说已经有了另一台乙。编译用什么系统、命令到底送给谁、工具打开文件时能看见哪些目录，可以分别试出不同的答案。刚才要是哪次读用了十秒钟才回来，哪怕四格颜色一个不差，慢在哪里，仍得沿着那次读取另外找。

拿文章开头的两台电脑来试，最后还可以补一句。「请第一条对话再读一次。」它要是还答 red，我们才知道刚才那番折腾有没有把邻居的目录也换掉。
