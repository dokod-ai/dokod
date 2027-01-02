import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BrowserViewCommand } from "@dokod/sdk";
import { BrowserViewError } from "@dokod/sdk/browser-live";
import { giveFiles, TabDownloads, type RemoteTabDownload } from "./tab-files.ts";

const part = 128 << 10;
const bytes = (size: number) => Uint8Array.from({ length: size }, (_, i) => i % 251);

describe("giveFiles", () => {
  it("sends the parts of every file in order, also of an empty one, and then hands them over", async () => {
    const sent: BrowserViewCommand[] = [];
    const large = bytes(part * 6 + 5);
    await giveFiles("c", [new File([large], "a.bin"), new File([], "空.txt")], async (command) => void sent.push(command));
    assert.deepEqual(sent.pop(), { type: "give_files", chooser: "c", accept: true });
    const parts = sent.filter((command) => command.type === "put_file_part");
    assert.deepEqual(parts.map(({ index, offset }) => [index, offset / part]), [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [1, 0]]);
    assert.deepEqual(Buffer.concat(parts.slice(0, 7).map(({ data }) => Buffer.from(data, "base64"))), Buffer.from(large));
    assert.deepEqual([parts[7]!.name, parts[7]!.data], ["空.txt", ""]);
  });

  it("stops at the first refusal and gives the page nothing", async () => {
    const sent: string[] = [];
    await assert.rejects(
      giveFiles("c", [new File([bytes(part * 9)], "a.bin")], async (command) => {
        sent.push(command.type);
        throw new BrowserViewError("no_room");
      }),
      { code: "no_room" },
    );
    assert.ok(sent.length <= 5 && !sent.includes("give_files"));
  });

  it("refuses a file that is too large before it sends any of it", async () => {
    const file = Object.defineProperty(new File([], "a.bin"), "size", { value: (50 << 20) + 1 });
    await assert.rejects(giveFiles("c", [file], () => assert.fail("sent")), { code: "file_too_large" });
  });
});

describe("TabDownloads", () => {
  function setup(answer?: (command: BrowserViewCommand) => void) {
    const file = bytes(part * 5 + 7), sent: BrowserViewCommand[] = [], reports: RemoteTabDownload["state"][] = [], saved: [string, Blob][] = [];
    const downloads: TabDownloads = new TabDownloads(
      async (command) => {
        sent.push(command);
        answer?.(command);
        if (command.type !== "get_file_part") return;
        const data = Buffer.from(file.subarray(command.offset, command.offset + part)).toString("base64");
        downloads.part({ type: "file_part", file: command.file, offset: command.offset, data });
      },
      ({ state }) => reports.push(state),
      (name, blob) => saved.push([name, blob]),
    );
    return { downloads, file, sent, reports, saved };
  }
  const completed = (size: number) => ({ type: "download", file: "d", name: "报告.pdf", size, state: "completed" }) as const;

  it("saves a completed download and only then lets the Browser forget it", async () => {
    const { downloads, file, sent, reports, saved } = setup();
    await downloads.follow({ ...completed(0), state: "inProgress" });
    assert.equal(sent.length, 0);
    await downloads.follow(completed(file.length));
    assert.equal(saved[0]![0], "报告.pdf");
    assert.deepEqual(new Uint8Array(await saved[0]![1].arrayBuffer()), file);
    assert.deepEqual(sent.at(-1), { type: "forget_file", file: "d" });
    assert.deepEqual(reports, ["saving", "saving", "saved"]);
  });

  it("leaves a download in the Browser where files cannot be saved", async () => {
    const sent: BrowserViewCommand[] = [], reports: RemoteTabDownload["state"][] = [];
    const downloads = new TabDownloads(async (command) => void sent.push(command), ({ state }) => reports.push(state), undefined);
    await downloads.follow(completed(part));
    assert.deepEqual([sent, reports], [[], ["saving", "elsewhere"]]);
  });

  it("leaves a download to the window that already saves it", async () => {
    const { downloads, file, reports, saved } = setup(() => {
      throw new BrowserViewError("denied");
    });
    await downloads.follow(completed(file.length));
    assert.deepEqual([saved.length, reports], [0, ["saving", "elsewhere"]]);
  });

  it("says so when a download fails", async () => {
    const failures: RemoteTabDownload["failure"][] = [];
    const downloads = new TabDownloads(async () => {}, ({ failure }) => failures.push(failure), () => {});
    await downloads.follow({ ...completed(0), state: "canceled" });
    await downloads.follow({ ...completed((50 << 20) + 1), state: "canceled" });
    await downloads.follow(completed(part));
    assert.deepEqual(failures, ["stopped", "too_large", undefined, "unfinished"]);
  });
});
