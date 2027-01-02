**SEO 标题**：让 Agent 验收导出按钮，从打开浏览器到找回第 51 单 | dokod

**核心关键词**：浏览器验收、云端开发与验收、dokod

**Meta 描述**：验收导出按钮，先让浏览器点一个最小的按钮，再从恰好 51 行的 CSV 里找出漏掉的订单。

# 让 Agent 验收导出按钮，从打开浏览器到找回第 51 单

我们在订单列表上加了个「导出 CSV」按钮。请 Agent 验收，它点了一下，浏览器开始下载，过了一会儿，目录里多了个 orders.csv。

能算验收通过吗？

先别忙着回答。把刚才那张订单列表翻到第二页。第二页孤零零地放着一张订单。打开 orders.csv，搜一下它的订单号。

我们这次想知道的，正是这一张有没有跟着下来。

## 先找一个肯定能点的按钮

要是 Agent 一上来就说按钮点不了，问题倒多了。按钮还没出来？弹窗挡住了？还是它用的那个浏览器压根没跑起来？

做 dokod 云电脑的镜像时，我们有一段专门试浏览器的程序。那时候连订单项目都没有，找个什么按钮给它点呢？

自己写一个。下面把样式先去掉。

```text
await page.setContent(
  '<button onclick="this.textContent=\'clicked\'">click</button>'
)
const button = page.getByRole('button')
await button.click()
assert.equal(await button.textContent(), 'clicked')
```

不用访问任何网站。点前叫 click，点后叫 clicked，光把页面加载出来可过不了最后这一关。

这还替我们分清了一件事。项目里能找到 Playwright 这个包，和它能在这台电脑上打开 Chromium，中间还隔着浏览器本身和系统里的一些库。比如在新机器上跑，第一句导入就报错，先看项目依赖。到了 `chromium.launch()` 才说找不到可执行文件，连上面这几行 HTML 都还没读到，改按钮有什么用呢？

经常换机器，可以把要装的东西写进[开发容器的配置](https://containers.dev/overview)，或照 [Playwright 的持续集成示例](https://playwright.dev/docs/ci)在跑之前装齐。用它的[容器镜像](https://playwright.dev/docs/docker)也要对一下项目里的包版本。要不镜像里有一个浏览器，程序偏去找另一个版本。[云端会话的准备脚本](https://code.claude.com/docs/en/cloud-environments#setup-scripts-vs-sessionstart-hooks)也适合放这种每次开工都要做的事。

顺便还想试一下截图。让它截一张当前窗口，再截一张完整网页。只有这么一个按钮，两张图一模一样。两次都只截了窗口，我们也发现不了。

所以真正用来验收的那一页，窗口定成 320 × 200，页面偏偏拉到 600 像素高。按钮也给个固定的大小，再单独截一次。然后去读三张 PNG 里记的宽和高。

```text
窗口    320 × 200
整页    320 × 600
按钮    100 × 40
```

多出来的四百个像素里什么也不用放。我们只想知道它截到那里没有。

照这个尺寸在 Chromium 里试一遍，把页面的默认外边距去掉，按钮定成 100 乘 40，设备像素比用 1。三份图的宽高可以直接读出来，连看图程序也不用开。

```text
const size = png => [png.readUInt32BE(16), png.readUInt32BE(20)]
console.log(size(await page.screenshot()))
console.log(size(await page.screenshot({fullPage: true})))
console.log(size(await button.screenshot()))
```

这次读到的三对数恰好就是上面那三对。这能验收截图工具。换成验收按钮颜色呢？把字改成白色，背景也改成白色，尺寸照样全对。可以再用 [Playwright 的截图对比](https://playwright.dev/docs/test-snapshots)跟认可过的页面比。不过就算两张图每个像素都一样，下面这个例子还是过不了。

## 多出来的一张订单

回头看订单页也一样。每页能放五十张，拿十张来试，「导出这一页」和「导出全部」怎么试都一样。

先约好按钮的意思。选了「已付款」，要把符合条件的全导出来，翻到第几页都一样。我们在测试库里放五十一张已付款的订单，编号从 P001 到 P051。再加一张没付款的 U001。按订单号从小到大排好。

先把一层透明的东西盖在按钮上。比如筛选的时候盖了层遮罩，订单回来了，转圈的图标撤了，遮罩忘了撤。肉眼看上去什么都没有。偏偏 [Playwright 点按钮](https://playwright.dev/docs/actionability)之前还会问一句，点在这里，接到点击的是不是它？

```text
const exportButton = page.getByRole("button", {name: "导出 CSV"})
console.log(await exportButton.evaluate(el => {
  const r = el.getBoundingClientRect()
  return document.elementFromPoint(
    r.x + r.width / 2, r.y + r.height / 2
  ).className
}))
```

我在刚才的空白页里放了个导出按钮，后面再放一层铺满窗口的 `<div class="mask" style="position:fixed;inset:0"></div>`。上面印出来的是 `mask`。这里只探按钮的正中间。要是改成进页面脚本直接调按钮自己的 `click()`，反倒可能下载成功。用鼠标来的人怎么办？

现在真去点按钮。下面用普通的 [Playwright 下载接口](https://playwright.dev/docs/downloads)举例，页面已经选好「已付款」。

```text
const pending = page.waitForEvent('download')
await page.getByRole('button', {name: '导出 CSV'}).click()
const download = await pending
await download.saveAs('orders.csv')
```

第一行先挂好监听，第三行才等。如果先点，碰上下载开始得很快，再去听，刚才那一下可能已经错过了。

用独立云浏览器时还多一步。浏览器下载到了它那边，跑核对脚本的电脑得拿到这个文件才行。要是脚本说找不到 orders.csv，先看文件到了哪台电脑，别急着去翻导出接口。

还有个容易混的地方。[普通 Playwright](https://playwright.dev/docs/downloads) 的 `saveAs` 能等文件下完。dokod 云浏览器里的脚本跑完以后，宿主还要把文件导出来。脚本说自己跑到了最后一行，返回的文件列表里却可能有一项写着导出失败。现在换成查那一项，跟从头再点一遍，查到的是两件不同的事。

我们也可以故意把下载的内容缩成两个字母 `ok`。临时页面上放个带 `download="orders.csv"` 的链接，地址写 `data:text/csv,ok`，让按钮点这个链接。这样连订单服务器都不用开，就可以把前面等事件、存文件这一小段单独试完。拿到文件再打开，里面也确实只有 `ok`。文件名能叫 orders，里面可不一定有订单。

## 数出来正好五十一行

我们故意把第一单的备注写成两行。

```text
订单号,实付金额,备注
P001,12.50,"工作日送达,
请先打电话"
P002,19.00,放前台
```

去掉表头，有三行，几张订单？两张。

要是文件里恰好漏掉了 P051，剩下五十张，加上多出来的这一行，数出来还真是五十一。用 [CSV 解析器](https://docs.python.org/3/library/csv.html)读就能分清楚了。

数对了记录数还可以再出一道题。把最后一张换成 P050，让 P050 出现两次。数量没错。改用集合来查重呢？能查出少了 P051，但要是五十一张都在，另外多抄了一次 P050，两个集合还是一样。

我们索性给每个订单号都记个数。

```text
import csv
from collections import Counter

expected = Counter(f'P{i:03d}' for i in range(1, 52))
with open('orders.csv', encoding='utf-8-sig', newline='') as f:
    rows = csv.DictReader(f)
    assert rows.fieldnames == ['订单号', '实付金额', '备注']
    actual = Counter(row['订单号'] for row in rows)

print('少了', expected - actual)
print('多了', actual - expected)
```

拿两张 P050、没有 P051 的那份文件来试，第一行报少一张 P051，第二行报多一张 P050。把最后一张换成未付款的 U001，第二行又能告诉我们筛选也出了问题。这份程序还没对过金额，验收报告里先别写「金额正确」。

刚才这几份数据，拿 [Python 的 csv 模块](https://docs.python.org/3/library/csv.html) 真读一遍。每份第一单都留着那次换行。下面中间那列特意拿最容易写的办法算，数文本行，再减掉表头。

```text
前五十张后面添什么    文本行减一    少了        多了
什么也不添                 51       P051        无
再添一次 P050              52       P051        P050
添 U001                   52       P051        U001
添 P051                   52       无          无
```

如果要顺手验金额，也别把两边的总数加起来一比就交差。第一单 12.50，第二单 19.00，互相填反，总额还是 31.50。用订单号把两份记录对齐，再对每张单的实付金额。要是订单号也有重复，就先把第二行那个毛病查完。

## 再点一次

要是第一次确实只拿到了 P001 到 P050，我们还有个很便宜的试法。筛选条件不动，翻到第二页，再点一次。

这回只拿到 P051，就去看点按钮的时候，有没有带着当前页码发请求。连请求也没发，先找前端是不是直接把眼前这张表存下来了。

这回还是 P001 到 P050，就把两次请求摊开比一比。页码总是 1，还是根本没传页码，接口默认只给五十条？

所以请 Agent 跑这一趟时，我们会多要一样东西。两次下载的文件都给我留下，分别叫 `page-1.csv` 和 `page-2.csv`。免得第二次点完，手里又只剩一份。
