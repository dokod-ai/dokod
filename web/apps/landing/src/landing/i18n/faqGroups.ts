import { cloudFaq } from './faqCloud.ts';

export const faqGroups = (code: string) => ({
  /* 访客最关心的条目排在各组前面。黑猫（mascot/stage.mjs）按编号指路，q8 是登录 */
  product: ['q13', 'q14', 'q16', ...(Object.hasOwn(cloudFaq, code) ? ['q17'] : []), 'q11', 'q1'],
  safety: ['q3', 'q8'],
  tasks: ['q9', 'q10'],
  cost: ['q12', 'q7'],
});
