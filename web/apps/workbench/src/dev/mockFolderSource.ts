import { useMemo, useState } from "react";
import { FixedWorkspaceTag } from "../shared/chat/FixedWorkspaceTag";
import { PromptWorkspacePalette } from "../shared/chat/PromptWorkspacePalette";
import {
  PromptFolderError,
  type PromptFolder,
  type PromptFolderProblem,
  type PromptFolderSource,
} from "../shared/chat/promptFolders";
import type { PromptComputerMention } from "../shared/chat/promptTypes";

/**
 * Made-up computers and folders for the fixed workspace preview. Nothing here reads a real
 * computer, and the real home never loads it.
 */
interface MockComputer {
  readonly id: string;
  readonly kind: PromptComputerMention["computerKind"];
  readonly name: string;
  readonly status: PromptComputerMention["status"];
  readonly tasks: number;
  readonly folders: readonly string[];
  readonly recent: readonly string[];
  /** Folders, or "" for the whole computer, that cannot be read. */
  readonly problems?: Readonly<Record<string, PromptFolderProblem>>;
}

const COMPUTERS: readonly MockComputer[] = [
  {
    id: "mac",
    kind: "local",
    name: "Mac",
    status: "ready",
    tasks: 1,
    folders: [
      "Desktop", "Documents/合同/2026 已归档/第四季度", "Documents/合同/待签", "Documents/报表/月报",
      "Documents/报表/季报", "Documents/客户访谈", "Documents/空文件夹", "Downloads/调研", "Movies", "Music",
      "Pictures/产品截图", "code/dokod/web", "code/dokod/desktop", "code/dokod/clients",
      "code/一个名字特别长用来检查截断效果的项目文件夹-2026-最终版-不要删除",
    ],
    recent: ["Documents/合同", "Documents/报表", "code/dokod"],
    problems: { Desktop: "denied" },
  },
  {
    id: "mac-mini",
    kind: "local",
    name: "Mac mini",
    status: "ready",
    tasks: 0,
    folders: ["Documents/报表", "Downloads", "Projects/品牌设计/原图", "Projects/品牌设计/导出"],
    recent: ["Projects/品牌设计"],
  },
  {
    id: "cloud-1",
    kind: "cloud",
    name: "云电脑 1",
    status: "ready",
    tasks: 2,
    folders: ["dokod/web", "dokod/desktop", "数据分析/季度报表", "演示资料"],
    recent: [],
  },
  {
    id: "cloud-pro",
    kind: "cloud",
    name: "Claude - pro",
    status: "paused",
    tasks: 0,
    folders: ["前端项目/src", "前端项目/docs", "内部工具", "工作文档/合同"],
    recent: ["工作文档/合同"],
  },
  {
    id: "macbook-air",
    kind: "local",
    name: "MacBook Air",
    status: "offline",
    tasks: 0,
    folders: [],
    recent: [],
  },
  {
    id: "imac",
    kind: "local",
    name: "iMac",
    status: "ready",
    tasks: 0,
    folders: [],
    recent: [],
    problems: { "": "update_required" },
  },
];

const LIST_DELAY_MS = 450;
const WAKE_DELAY_MS = 1800;

function folderAt(computerId: string, path: string): PromptFolder {
  const names = path.split("/");
  const step = (end: number) => ({ path: names.slice(0, end).join("/"), name: names[end - 1]! });
  return {
    computerId,
    ...step(names.length),
    parents: names.slice(0, -1).map((_, index) => step(index + 1)),
  };
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export type MockClient = "mac" | "web";

export function mockTaskCount(computerId: string): number {
  return COMPUTERS.find((item) => item.id === computerId)?.tasks ?? 0;
}

export function useMockFolderSource(
  client: MockClient,
  statusLabel: (status: PromptComputerMention["status"]) => string | undefined,
) {
  const [pinned, setPinned] = useState<PromptFolder | null>(null);
  const [recent, setRecent] = useState<readonly PromptFolder[]>(() =>
    COMPUTERS.flatMap(({ id, recent: paths }) => paths.map((path) => folderAt(id, path))),
  );
  const [awake, setAwake] = useState<ReadonlySet<string>>(new Set());
  const [dropped, setDropped] = useState<readonly string[]>([]);

  const computers = useMemo<readonly PromptComputerMention[]>(
    () =>
      COMPUTERS.map(({ id, kind, name, status: initial }) => {
        const status = awake.has(id) ? "ready" : initial;
        return {
          computerId: id,
          computerKind: kind,
          name,
          status,
          statusLabel: statusLabel(status),
          searchKeywords: kind === "local" ? "local mac 本地 电脑" : "cloud 云电脑 电脑",
        };
      }),
    [awake, statusLabel],
  );

  const source: PromptFolderSource = {
    Palette: PromptWorkspacePalette,
    Tag: FixedWorkspaceTag,
    pinned,
    recent: (computerId) => recent.filter((folder) => folder.computerId === computerId),
    async list(computerId, path) {
      await wait(LIST_DELAY_MS);
      const computer = COMPUTERS.find((item) => item.id === computerId)!;
      const problem = computer.problems?.[path];
      if (problem) throw new PromptFolderError(problem);
      const prefix = path ? `${path}/` : "";
      const all = computerId === "mac" ? [...computer.folders, ...dropped] : computer.folders;
      const names = all
        .filter((item) => item.startsWith(prefix))
        .map((item) => item.slice(prefix.length).split("/")[0]!);
      return [...new Set(names)].map((name) => folderAt(computerId, prefix + name));
    },
    async wake(computerId) {
      await wait(WAKE_DELAY_MS);
      setAwake((current) => new Set(current).add(computerId));
    },
    pin(folder) {
      setPinned(folder);
      setRecent((current) => [
        folder,
        ...current.filter(
          (item) => item.computerId !== folder.computerId || item.path !== folder.path,
        ),
      ]);
    },
    unpin: () => setPinned(null),
    async locateDropped(file) {
      // A web page never learns where a dropped folder is; only the Mac app can tell.
      if (client === "web") return null;
      const path = `Downloads/${file.name}`;
      setDropped((current) => [...current, path]);
      return folderAt("mac", path);
    },
  };
  return { computers, source };
}
