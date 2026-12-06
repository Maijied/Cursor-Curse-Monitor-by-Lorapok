/**
 * Classifies a `settings` storage change so the background worker only reacts
 * to edits that matter.
 *
 * Background: the worker used to re-run refresh + heartbeat on *every* settings
 * write, and the heartbeat itself writes settings. Firefox fires
 * storage.onChanged even for identical values, so this became a tight
 * ping loop (Dec 2026 incident: ~118k pings in 3h from one install).
 */

/** Bookkeeping fields the worker writes itself; changes to them never trigger work. */
const BOOKKEEPING_KEYS = new Set<string>([
  "lastPingDay",
  "lastSeenVersion",
  "installId",
  "subscribedEmail",
  "subscribeSnoozeUntil",
  "subscribeDeclined",
]);

const SCHEDULE_KEYS = ["pollIntervalMinutes", "anonymousUsageStats"];

export interface SettingsChange {
  /** Keys whose values actually differ (deep, JSON-based). */
  changedKeys: string[];
  /** Poll/heartbeat alarms need rescheduling. */
  reschedule: boolean;
  /** Usage snapshot should be refreshed (auth, account, budget/warn settings). */
  refresh: boolean;
  /** Active account switched; reset per-account warning state. */
  accountSwitched: boolean;
}

type SettingsLike = Record<string, unknown> | null | undefined;

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

export function classifySettingsChange(oldValue: SettingsLike, newValue: SettingsLike): SettingsChange {
  const before = oldValue ?? {};
  const after = newValue ?? {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changedKeys = [...keys].filter((k) => !same(before[k], after[k]));
  const meaningful = changedKeys.filter((k) => !BOOKKEEPING_KEYS.has(k));
  return {
    changedKeys,
    reschedule: meaningful.some((k) => SCHEDULE_KEYS.includes(k)),
    refresh: meaningful.length > 0,
    accountSwitched: changedKeys.includes("activeAccountId"),
  };
}
