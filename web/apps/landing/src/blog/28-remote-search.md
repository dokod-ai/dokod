**SEO 标题**：搜十万行代码，只传回七行 | dokod

**核心关键词**：远程搜索、跨电脑与本地 Agent 联动、dokod

**Meta 描述**：搜函数、数行数、把结果顺手存下来。移动一个引号，哪些东西会跟着换电脑？

# 搜十万行代码，只传回七行

我们要给 `calculatePrice` 添一个参数。先别改，找找谁在用它。

```text
rg -n -F 'calculatePrice(' src
```

项目放在 Mac 上。就算 `src` 里有十万行代码，假定搜出来只有七行，端到我们面前的也只有七行。至于十万行里头哪些看过、哪些跳过，交给 rg 去操心好了。

现在换云电脑上的 Agent 来敲这条命令。它也能打开 Mac 上的文件。我们还能只传这七行吗？

## 让谁来翻书

要是 rg 在云电脑上运行，它就得一个文件一个文件地去看。碰上没读过的内容，得从 Mac 取。一个两万行的文件里连一次 `calculatePrice` 都没出现，往往也要读过才知道。

把 rg 放回 Mac 呢？两万行在 Mac 上读完，没搜着，连一行正文也不用送回来。

自己坐在电脑前面，偶尔替同事查一下，拿 [SSH](https://man.openbsd.org/ssh) 过去敲一行就行。要接着改函数、查定义、打断点，来来回回得开十几份文件，[VS Code Remote – SSH](https://code.visualstudio.com/docs/remote/ssh) 可以把服务器和不少扩展放到项目那一头去跑。屏幕前的人仍坐在原地。

我们这次只问「谁在用」。其实还可以把项目先同步到云电脑。第一次得等，同步过一次以后搜十回都在手边。可我们刚在 Mac 里给函数添了一个调用，还没提交。要是云里那份昨天就有了，今天搜出来七行，少的那一行恰好是现在最想让人改的。先拿项目所在的目录当准，免得开头还得问两份代码齐了没有。

偏巧这回我们还嫌七行多。想先知道一共几行，再决定花多少工夫改。用过 SSH 的朋友可以看看下面两条命令。这里把 Mac 的连接名写成 `mac`，项目在主目录的 `shop` 下面。

```text
ssh mac 'cd shop && rg -n -F "calculatePrice(" src' | wc -l
ssh mac 'cd shop && rg -n -F "calculatePrice(" src | wc -l'
```

不过是把右边的单引号挪了挪，打在屏幕上的都是 7。

第一条，Mac 把七行送给云电脑，云电脑再来数。第二条，数数的人也跟着进了引号，Mac 数完，只把结果送回来。今天是七行，换成在访问日志里找一整天的请求，差别就大了。

<figure class="b-diagram">
<a href="/landing/blog-figures/remote-search.jpg" target="_blank" rel="noopener noreferrer">
<svg viewBox="0 0 912 642" role="img" aria-label="在云电脑搜索、在 Mac 搜索和在 Mac 直接计数，分别传输扫描内容、匹配行和计数">
  <svg y="0" width="912" height="206" viewBox="1624 0 912 206">
    <image href="/landing/blog-figures/remote-search.jpg" width="2560" height="2560"/>
  </svg>
  <svg x="88" y="218" width="736" height="206" viewBox="845 0 736 206">
    <image href="/landing/blog-figures/remote-search.jpg" width="2560" height="2560"/>
  </svg>
  <svg x="67" y="436" width="778" height="206" viewBox="25 0 778 206">
    <image href="/landing/blog-figures/remote-search.jpg" width="2560" height="2560"/>
  </svg>
</svg>
</a>
</figure>

## 拿一段十万行的文字量一量

先别接网。让一头老老实实往外写十万行。为了用眼睛也能验算，绝大多数行写一样的话，每隔一万二千五百行才换一句，最后一行不换。

```text
generate_search_sample() {
  awk 'BEGIN {
    for (i=1; i<=100000; i++) {
      if (i%12500==0 && i<100000) print "calculatePrice(cart)"
      else print "render(cart)"
    }
  }'
}
generate_search_sample | wc -lc
generate_search_sample | rg --color never -n -F 'calculatePrice(' | wc -lc
```

这次在 Linux 上跑出来，左边一列是行数，右边是字节。

```text
100000    1300056
     7        189
```

拿第一条结果来拆，是 `12500:calculatePrice(cart)`。五个数字，一个冒号，二十个字符，还有个看不见的换行。一行 27 字节。最后一次在第 87500 行，也恰好五位数，所以加起来是 189。

现在可以在这条管道里挑个位置画条竖线，当成两台电脑之间那根网线。画在 `rg` 左边，得过 1300056 个字节。画在右边，189 个字节。把数行的也挪过去，只剩一个 7 和末尾的换行。

这里喂给 `rg` 的是一股文字，连个文件名都没有。放到真正的 src 里搜，最好把文件名也打出来。还有协议自己的开销。再说，这十万行长得太像，随便压一压就小得很。拿两个数相除，说过海快了几千倍，那可就算过头了。

## 不如替它挪一下

既然这么容易辨认，我们可不可以写个程序，凡是搜文件的命令就拿到 Mac 跑，后面几句看看情况再定？

给刚才的管道加一截。七行里哪几行要改，一会儿还得逐个看。数之前顺手留个底。

```text
cd shop && rg -n -F 'calculatePrice(' src | tee matches.txt | wc -l
```

`tee` 会抄一份存进 `matches.txt`，另一份照旧传给 `wc`。现在请问，`matches.txt` 放哪儿了？

按这句话的写法，当然在 `shop` 里。要是我们把前半段拿到 Mac 跑，从 `tee` 开始留给云电脑，搜出来的行数仍然很对，等到打开文件就找不着了。

只好接着教那个程序认 `cd`，还要教它，目录没进去，`&&` 后头这一串都不要做。等它学完引号、管道、重定向，再碰上一个自己写的 `check-price` 脚本，里面到底要打开哪些文件，总不能进去把脚本也读一遍。

Mac 上倒有个现成的程序懂得怎么办。

## 把目录也给它

在 dokod 里给云电脑上的 Agent 选好 Mac 上的项目。走跨机命令工具时，整段 shell 命令连同工作目录一道交过去，由 Mac 上的 shell 来解释。既然已经在 `shop` 里了，这次就直接写

```text
rg -n -F 'calculatePrice(' src | tee matches.txt | wc -l
```

Mac 负责打开源文件，也负责在项目里写下 `matches.txt`。再要看其中一处的上下文，才去打开那一个文件。

为什么还要送工作目录？在自己的终端里连敲两句，前一句 `cd shop`，后一句搜 `src`。前一句已经结束，替我们记得现在站在哪儿的那个 shell 却还在。换成前后两次分别起 Bash 的命令调用，第一位记得自己进了 shop，第二位上班时可没见过他。

所以碰到「我刚才还进得去」这种事，我会请它在同一次调用里先印一下 `pwd`，接着查 `src`。要么一开始就把工作目录定在那里，要么把 `cd shop &&` 留在这次命令开头。还要看起点，已经站在 shop 里面，再走一次，找的便是 `shop/shop`。

过了一会儿，Agent 又搜了一遍。奇怪，这回它说一行都没找到。我们请它把刚存的结果也拿出来看看。

```text
wc -l matches.txt
0 matches.txt
```

上一次明明还有七行。我们还没动手改呢，那七行到哪儿去了？

## 零是最后一个人报的

把目录名从 `src` 故意拼成 `scr`，找一个没有这个目录的地方试试。

```text
rg -n -F 'calculatePrice(' scr | wc -l
```

rg 朝标准错误报了一句「找不到目录」。标准输出里一行也没有。`wc` 接到空空的管道，老老实实报了个 0。按 [Bash 默认的管道规则](https://www.gnu.org/software/bash/manual/html_node/Pipelines.html)，问整条命令成没成功，拿到的还是最后那个程序的退出状态。

把前面存文件的那一截也接回去，在练习目录里换个新名字试。别拿昨天那份做试验。

```text
rg -n -F 'calculatePrice(' scr | tee today.txt | wc -l
wc -l today.txt
```

又是零行。这回知道 `matches.txt` 怎么空的了。`tee` 刚一上班就把文件打开准备重写。在它眼里，没人给它送一行字，跟有人特意要存一份空结果，没什么分别。

在 [Bash](https://man7.org/linux/man-pages/man1/bash.1.html) 里还可以紧跟着看两位各自的回答。

```text
rg -n -F 'calculatePrice(' scr | wc -l
echo "$?" "${PIPESTATUS[@]}"
```

这一回，除了找不到目录的报错，屏幕上有两行数。

```text
0
0 2 0
```

第一行是 `wc` 数出了零行。第二行头一个零说整条管道成功了。后两个数才是 `rg` 报错，`wc` 成功。把 `set -o pipefail` 打开再试，数出来照样是零，整条管道的退出状态却成了 2。把目录拼对，搜个确实没有的名字，[rg 的退出状态](https://manpages.debian.org/bookworm/ripgrep/rg.1.en.html#EXIT_STATUS)又是 1。两个都没搜出东西，理由可差远了。

所以我们会先拿掉后半截，让 rg 自己把话说完。碰到连 rg 都找不着的情况，就在刚才那个命令工具里敲 `pwd` 和 `command -v rg`。云电脑装过它，并不见得 Mac 这次也能找到它。

找回那七行以后，里面说不定还有这么一行。

```text
return calculatePrice(a) - calculatePrice(b)
```

这回轮到我们自己数错了。一行里得改两处。再去看看定义本身、带空格的写法，以及[默认会跳过的文件](https://github.com/BurntSushi/ripgrep/blob/master/GUIDE.md)。给函数添完参数，项目原有的类型检查和测试，也得跟着跑一遍。

还是那七行，只在第七行多写一次调用。试试 `rg -o -F 'calculatePrice(' src | wc -l`，这次按匹配项一条条印，能数到 8。把 `-o` 换成 `-C 2`，看看前后两行，才好分辨是调用、示例，还是一段注释。

要是搜出来七百行，就先用 `-l` 列文件名，从结算和历史订单那几份看起。怀疑有一份生成出来的代码没算上，可以先对照 [ripgrep 默认跳过的文件](https://github.com/BurntSushi/ripgrep)，再单独指定那份文件去查。
