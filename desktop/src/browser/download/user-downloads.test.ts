import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test, type TestContext } from "node:test";

import { UserDownloads, type UserDownload } from "./user-downloads.ts";

const address = "https://dokod.ai/download/mac";

class FakeItem extends EventEmitter {
  path = "";
  received = 0;
  total = 200;
  speed = 0;
  canceled = 0;
  readonly source: string;
  constructor(source = address) {
    super();
    this.source = source;
  }
  getFilename() { return "dokod.dmg"; }
  setSavePath(path: string) { this.path = path; }
  getSavePath() { return this.path; }
  getURLChain() { return [this.source, "https://dokod.ai/dokod.dmg"]; }
  getURL() { return "https://dokod.ai/dokod.dmg"; }
  getState() { return "progressing"; }
  getReceivedBytes() { return this.received; }
  getTotalBytes() { return this.total; }
  getCurrentBytesPerSecond() { return this.speed; }
  cancel() {
    this.canceled += 1;
    this.emit("done", {}, "cancelled");
  }
}

function setUp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "dokod-user-downloads-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const finished: UserDownload[] = [];
  const downloads = new UserDownloads({ dir: () => dir, onChanged: () => {}, onFinished: (download) => finished.push(download) });
  const begin = (item = new FakeItem(), tabId = "tab_1") => {
    downloads.begin(item as unknown as Electron.DownloadItem, tabId);
    return item;
  };
  return { dir, downloads, finished, begin };
}

test("下载的进度、剩余时间和结果", (t) => {
  const { dir, downloads, finished, begin } = setUp(t);
  const item = begin();
  assert.equal(downloads.running(address)?.tabId, "tab_1");
  Object.assign(item, { received: 50, speed: 40 });
  item.emit("updated", {}, "progressing");
  const { id, ...saving } = downloads.list()[0]!;
  assert.deepEqual(saving, { tabId: "tab_1", url: address, filename: "dokod.dmg", state: "saving", receivedBytes: 50, totalBytes: 200, secondsLeft: 4 });

  item.emit("done", {}, "completed");
  assert.equal(downloads.get(id)?.state, "saved");
  assert.equal(downloads.get(id)?.secondsLeft, undefined);
  assert.equal(downloads.pathOf(id), join(dir, "dokod.dmg"));
  assert.equal(downloads.running(address), null);
  assert.deepEqual(finished.map(({ state }) => state), ["saved"]);
  assert.equal(downloads.dismiss(id), true);
  assert.deepEqual(downloads.list(), []);
});

test("中断后算失败，重新下载沿用同一条记录", async (t) => {
  const { downloads, finished, begin } = setUp(t);
  const item = begin();
  item.emit("updated", {}, "interrupted");
  await new Promise((resolve) => setImmediate(resolve));
  const { id } = downloads.list()[0]!;
  // Canceling the interrupted item removes its partial file, and does not count as the user's cancel.
  assert.equal(item.canceled, 1);
  assert.equal(downloads.get(id)?.state, "failed");
  assert.deepEqual(finished.map(({ state }) => state), ["failed"]);

  assert.equal(downloads.repeat(id), address);
  assert.equal(downloads.repeat(id), null);
  const again = begin();
  assert.deepEqual(downloads.list().map((download) => [download.id, download.state]), [[id, "saving"]]);
  again.emit("done", {}, "completed");
  assert.equal(downloads.get(id)?.state, "saved");
});

test("用户取消不算完成；重新下载还没开始时也能取消", (t) => {
  const { downloads, finished, begin } = setUp(t);
  begin();
  const { id } = downloads.list()[0]!;
  assert.equal(downloads.dismiss(id), false, "a running download stays on the list");
  assert.equal(downloads.cancel(id), true);
  assert.equal(downloads.cancel(id), false);
  assert.equal(downloads.get(id)?.state, "cancelled");

  downloads.repeat(id);
  assert.equal(downloads.cancel(id), true);
  const late = begin();
  assert.equal(late.canceled, 1);
  assert.deepEqual(downloads.list().map(({ state }) => state), ["cancelled"]);
  assert.deepEqual(finished, []);
});

test("网页自己生成的文件不把内容当地址发给工作台", (t) => {
  const { downloads, begin } = setUp(t);
  const source = "data:text/csv,a%2Cb";
  begin(new FakeItem(source)).emit("done", {}, "interrupted");
  const { id, url, filename } = downloads.list()[0]!;
  assert.equal(url, "");
  assert.equal(filename, basename(downloads.pathOf(id)!));
  assert.equal(downloads.repeat(id), source);
});
