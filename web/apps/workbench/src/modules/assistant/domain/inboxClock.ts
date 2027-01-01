export function formatLocalDateKey(ms: number): string {
  const date = new Date(ms);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function localDateKeyToNoonMs(dayKey: string): number {
  const [year, month, day] = dayKey.split("-").map(Number);
  return new Date(year || 1970, (month || 1) - 1, day || 1, 12, 0, 0, 0).getTime();
}

export interface InboxClock {
  getNowMs(): number;
  getLocalDateKey(): string;
  subscribeMinute(listener: () => void): () => void;
  subscribeLocalDate(listener: () => void): () => void;
  tick(nextNowMs?: number): void;
}

/**
 * Shared non-React clock for Inbox rows:
 * - Relative-time leaf nodes subscribe to minute ticks.
 * - Calendar invitation/conflict cards subscribe only to local YYYY-MM-DD rollovers.
 */
export function createInboxClock(initialNowMs = Date.now()): InboxClock {
  let nowMs = initialNowMs;
  let localDateKey = formatLocalDateKey(initialNowMs);
  const minuteListeners = new Set<() => void>();
  const dayListeners = new Set<() => void>();

  return {
    getNowMs() {
      return nowMs;
    },
    getLocalDateKey() {
      return localDateKey;
    },
    subscribeMinute(listener) {
      minuteListeners.add(listener);
      return () => {
        minuteListeners.delete(listener);
      };
    },
    subscribeLocalDate(listener) {
      dayListeners.add(listener);
      return () => {
        dayListeners.delete(listener);
      };
    },
    tick(nextNowMs = Date.now()) {
      nowMs = nextNowMs;
      for (const listener of minuteListeners) {
        listener();
      }
      const nextDayKey = formatLocalDateKey(nextNowMs);
      if (nextDayKey !== localDateKey) {
        localDateKey = nextDayKey;
        for (const listener of dayListeners) {
          listener();
        }
      }
    },
  };
}
