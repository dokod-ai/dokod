/* 文章分类和头版主推。键是文章网址里的那一段；新文章要在这里挂到一个分类下 */
export const FEATURED = 'agent-and-computers';

export const TOPICS = {
  start: ['claude-code-login', 'web-quickstart', 'agent-and-computers'],
  tasks: ['parallel-tasks', 'move-workspace', 'chat-and-voice', 'cross-computer-virtualization'],
  review: ['agent-code-review', 'browser-ui-review', 'github-automation'],
};

export type Topic = keyof typeof TOPICS;
export const TOPIC_IDS = Object.keys(TOPICS) as Topic[];

export function topicOf(slug: string): Topic {
  const topic = TOPIC_IDS.find(id => TOPICS[id].includes(slug));
  if (!topic) throw new Error(`Blog article ${slug} has no topic in topics.ts`);
  return topic;
}
