/* 两屏的电脑版，滚近了才下载 */
export { phone } from './kit.mjs';
import { oneWindow } from './window.mjs';
import { twoComputers } from './computers.mjs';
export const scenes = [oneWindow, twoComputers];
