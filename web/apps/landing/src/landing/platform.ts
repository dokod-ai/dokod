/* 首屏和页尾默认先放「在线使用」，谁都能打开；客户端只有 Mac 版，是 Mac 才把「下载客户端」挪到前面。
   挪的是节点，不用 CSS order，键盘走的顺序才和看到的一样。iPad 也自称 Mac，靠触屏分出来 */
if (/Mac/.test(navigator.platform) && navigator.maxTouchPoints < 2) {
  for (const row of document.querySelectorAll('.actions')) row.prepend(row.querySelector('[popovertarget]')!);
}
