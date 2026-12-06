import browser from "webextension-polyfill";
import { MESSAGE_TYPES } from "../lib/messaging";
import { captureAuthFromCursorCookies } from "../lib/authCapture";
import { refreshSnapshot } from "../lib/monitor";
import { maybeShowProductNotice } from "../lib/productNotices";
import { classifySettingsChange } from "../lib/settingsChanges";
import {
  extensionStorageKey,
  getLastPingAttemptAt,
  getOrCreateInstallId,
  getSettings,
  getSnapshot,
  saveToken,
  setLastPingAttemptAt,
} from "../lib/storage";
import { emailFromCursorToken } from "@lorapok/cursor-monitor-shared";

declare const __EXTENSION_VERSION__: string;

let warnedAtThreshold = false;

async function maybeNotify(snapshot: Awaited<ReturnType<typeof refreshSnapshot>>) {
  const budget = snapshot.budget;
  if (!budget) return;
  const settings = await getSettings();
  const percent = budget.usdBudgetActive
    ? budget.budgetPercentUsed
    : budget.percentUsed;
  if (percent >= settings.warnAtPercent && !warnedAtThreshold && percent < 100) {
    warnedAtThreshold = true;
    const id = "usage-warning";
    await browser.notifications.create(id, {
      type: "basic",
      iconUrl: browser.runtime.getURL("icons/icon-128.png"),
      title: "Cursor Usage Warning",
      message: budget.usdBudgetActive
        ? `Budget at ${Math.round(budget.budgetPercentUsed)}% ($${budget.spentUsd.toFixed(2)} / $${budget.capUsd.toFixed(2)}).`
        : `Cursor usage at ${Math.round(percent)}%.`,
    });
  }
  if (percent < settings.warnAtPercent) {
    warnedAtThreshold = false;
  }
}

function updateBadge(snapshot: Awaited<ReturnType<typeof refreshSnapshot>>) {
  if (!snapshot.budget) {
    void browser.action.setBadgeText({ text: "" });
    return;
  }
  const pct = Math.round(
    snapshot.budget.usdBudgetActive
      ? snapshot.budget.budgetPercentUsed
      : snapshot.budget.percentUsed
  );
  void browser.action.setBadgeText({ text: String(pct) });
  void browser.action.setBadgeBackgroundColor({
    color: pct >= 100 ? "#ff6b6b" : pct >= 80 ? "#f59e0b" : "#34d399",
  });
}

async function runRefresh(): Promise<void> {
  const settings = await getSettings();
  if (!settings.accessToken) {
    await captureAuthFromCursorCookies();
  }
  const snapshot = await refreshSnapshot();
  updateBadge(snapshot);
  await maybeNotify(snapshot);
  const refreshedSettings = await getSettings();
  await maybeShowProductNotice(refreshedSettings.productNotices);
  void browser.runtime.sendMessage({
    type: MESSAGE_TYPES.SNAPSHOT,
    payload: snapshot,
  });
}

browser.runtime.onMessage.addListener((message) => {
  const msg = message as { type: string };
  if (msg.type === MESSAGE_TYPES.REFRESH) {
    return runRefresh().then(() => getSnapshot());
  }
  if (msg.type === MESSAGE_TYPES.GET_SNAPSHOT) {
    return getSnapshot();
  }
  return undefined;
});

browser.runtime.onMessage.addListener((message, _sender) => {
  const msg = message as { type: string; token?: string; email?: string };
  if (msg.type === "tokenCaptured" && msg.token) {
    const email = msg.email ?? emailFromCursorToken(msg.token);
    return getSettings().then((settings) =>
      saveToken(msg.token, email, { setActive: !settings.accessToken }).then(() => runRefresh())
    );
  }
  if (msg.type === "probeAuth") {
    return captureAuthFromCursorCookies().then((captured) =>
      captured ? runRefresh().then(() => true) : false
    );
  }
  return undefined;
});

browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "poll-usage") {
    void runRefresh();
  }
  if (alarm.name === "usage-heartbeat") {
    void sendUsageHeartbeat();
  }
});

async function scheduleAlarm(): Promise<void> {
  const settings = await getSettings();
  const period = Math.max(1, settings.pollIntervalMinutes);
  await browser.alarms.clear("poll-usage");
  await browser.alarms.create("poll-usage", { periodInMinutes: period });
}

browser.storage.onChanged.addListener((changes, area) => {
  const settingsChange = changes[extensionStorageKey("settings")];
  if (area !== "local" || !settingsChange) return;

  // Only react to real, user-meaningful edits. Reacting to every write (including
  // the worker's own bookkeeping) created a ping/refresh feedback loop on Firefox.
  const change = classifySettingsChange(
    settingsChange.oldValue as Record<string, unknown> | undefined,
    settingsChange.newValue as Record<string, unknown> | undefined
  );
  if (change.accountSwitched) {
    warnedAtThreshold = false;
  }
  if (change.reschedule) {
    void scheduleAlarm();
    void scheduleHeartbeatAlarm({ pingNow: false });
  }
  if (change.refresh) {
    void runRefresh();
  }
});

browser.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (changeInfo.status !== "complete" || !tab.url) {
    return;
  }
  if (!/https:\/\/([a-z0-9-]+\.)*cursor\.com/i.test(tab.url)) {
    return;
  }
  void captureAuthFromCursorCookies().then((captured) => {
    if (captured) {
      void runRefresh();
    }
  });
});

void scheduleAlarm();
void scheduleHeartbeatAlarm();
void runRefresh();

const HEARTBEAT_MINUTES = 4;

/** Never ping more often than this, whatever triggers the call. */
const HEARTBEAT_MIN_GAP_MS = (HEARTBEAT_MINUTES * 60 - 30) * 1000;

async function sendUsageHeartbeat(): Promise<void> {
  const settings = await getSettings();
  if (!settings.anonymousUsageStats) return;

  // Throttle on the last *attempt* (success or failure), stored outside `settings`.
  const now = Date.now();
  const lastAttemptAt = await getLastPingAttemptAt();
  if (now - lastAttemptAt < HEARTBEAT_MIN_GAP_MS) return;
  await setLastPingAttemptAt(now);

  const installId = await getOrCreateInstallId();
  try {
    await fetch("https://cursor-dev.lorapok.tech/api/usage/ping", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        installId,
        os: "browser",
        host: "browser",
        version: __EXTENSION_VERSION__,
      }),
    });
    // Intentionally no `settings` write here: it would re-fire the storage
    // listener. The server answers 429 to bursts; there is nothing to retry.
  } catch {
    /* ignore */
  }
}

async function scheduleHeartbeatAlarm(opts: { pingNow?: boolean } = {}): Promise<void> {
  const settings = await getSettings();
  await browser.alarms.clear("usage-heartbeat");
  if (!settings.anonymousUsageStats) return;
  await browser.alarms.create("usage-heartbeat", { periodInMinutes: HEARTBEAT_MINUTES });
  if (opts.pingNow ?? true) {
    void sendUsageHeartbeat();
  }
}
