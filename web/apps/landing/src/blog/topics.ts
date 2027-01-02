/* 文章分类和头版主推。键是文章网址里的那一段；新文章要在这里挂到一个分类下 */
export const FEATURED = 'agent-and-computers';

export const CHAPTERS = [
  { name: '云电脑和工作台的性能', slugs: ['cloud-computer-startup', 'partial-clone', 'conversation-startup', 'long-conversations'] },
  { name: '任务中断与恢复', slugs: ['cloud-task-lifecycle', 'report-attachments', 'resume-streaming', 'retry-after-disconnect', 'disk-full', 'memory-pressure'] },
  { name: '云端开发与验收', slugs: ['verify-csv-export', 'preview-localhost', 'browser-handoff', 'cloud-browser-proxy', 'remote-browser-frames', 'browser-recording'] },
  { name: '多 Agent 并行与资源调度', slugs: ['agent-worktrees', 'worktree-cleanup', 'parallel-results', 'computer-scheduling', 'workspace-paths', 'shared-codex-process'] },
  { name: '跨电脑与本地 Agent 联动', slugs: ['cross-computer-agents', 'move-uncommitted-work', 'project-instructions', 'remote-search', 'remote-command-output', 'peer-connectivity', 'first-file-transfer', 'transfer-timeouts', 'remote-read-cache', 'remote-file-save', 'cache-invalidation', 'concurrent-file-writes'] },
];

export const TOPICS = {
  start: ['claude-code-login', 'web-quickstart', 'agent-and-computers'],
  tasks: ['parallel-tasks', 'move-workspace', 'chat-and-voice', 'cross-computer-virtualization'],
  review: ['agent-code-review', 'browser-ui-review', 'github-automation'],
  series: CHAPTERS.flatMap(chapter => chapter.slugs),
};

export type Topic = keyof typeof TOPICS;
export const TOPIC_IDS = Object.keys(TOPICS) as Topic[];

export function topicOf(slug: string): Topic {
  const topic = TOPIC_IDS.find(id => TOPICS[id].includes(slug));
  if (!topic) throw new Error(`Blog article ${slug} has no topic in topics.ts`);
  return topic;
}
