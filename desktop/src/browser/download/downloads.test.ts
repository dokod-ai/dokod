import assert from "node:assert/strict";
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { AgentDownloads, saveUserDownload } from "./downloads.ts";

test("AgentDownloads 同名文件不覆盖，未完成的读不到，只有本会话能看到，重启后仍可读取", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dokod-downloads-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const downloads = new AgentDownloads(root);

  const first = downloads.begin("ps_1", "tab-1", "../../report.csv");
  const second = downloads.begin("ps_1", "tab-1", "report.csv");
  assert.deepEqual([first.filename, second.filename], ["report.csv", "report (1).csv"]);
  assert.ok(first.path.startsWith(root));
  await writeFile(first.path, "one");
  await writeFile(second.path, "tw");
  downloads.finish(first.downloadId, "completed");

  assert.equal(await downloads.read("ps_1", second.downloadId), null);
  assert.equal(await downloads.read("ps_2", first.downloadId), null);
  // What a script makes is read the same way, and does not replace anything either.
  const [home, again] = [await downloads.save("ps_1", "../home.png", Buffer.from("a")), await downloads.save("ps_1", "home.png", Buffer.from("b"))];
  assert.deepEqual([await downloads.read("ps_1", home), await downloads.read("ps_1", again)].map(String), ["a", "b"]);
  assert.equal(await downloads.read("ps_2", home), null);

  const restarted = await new AgentDownloads(root).read("ps_1", first.downloadId);
  assert.equal(Buffer.from(restarted!).toString(), "one");
});

test("AgentDownloads 清理超过 24 小时的下载，较新的保留", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dokod-downloads-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const downloads = new AgentDownloads(root);
  const ids: string[] = [];
  for (const [name, hours] of [["old.csv", 25], ["new.csv", 23]] as const) {
    const { path, downloadId } = downloads.begin("ps_1", "tab-1", name);
    const savedAt = new Date(Date.now() - hours * 3600 * 1000);
    await writeFile(path, name);
    await utimes(path, savedAt, savedAt);
    downloads.finish(downloadId, "completed");
    ids.push(downloadId);
  }

  await downloads.prune();
  const left = await Promise.all(ids.map((id) => downloads.read("ps_1", id)));
  assert.deepEqual(left.map((file) => file && Buffer.from(file).toString()), [null, "new.csv"]);
});

test("用户的下载不覆盖同名文件，也不覆盖正在下载的", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "dokod-downloads-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "invoice.pdf"), "mine");
  const save = () => {
    const saved = { path: "", finish: () => {} };
    saveUserDownload({
      getFilename: () => "invoice.pdf",
      setSavePath: (path: string) => { saved.path = path; },
      once: (_event: string, done: () => void) => { saved.finish = done; },
    } as unknown as Electron.DownloadItem, dir);
    return saved;
  };

  const [first, second] = [save(), save()];
  assert.deepEqual([first.path, second.path], [join(dir, "invoice (1).pdf"), join(dir, "invoice (2).pdf")]);
  // The first was canceled and left no file.
  first.finish();
  assert.equal(save().path, first.path);
});
