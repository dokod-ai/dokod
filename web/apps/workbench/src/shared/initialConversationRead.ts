/**
 * The first read of a Task's conversation. Boot prefetch starts it before the page's services exist, so both must
 * ask for exactly this.
 */
export const INITIAL_OUTLINE_READ = {
  summarizeTools: true,
  viewMode: "outline",
  maxBodyBytes: 2048,
  pageSize: 40,
} as const;
