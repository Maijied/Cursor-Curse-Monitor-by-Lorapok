// Regression test for the Dec 2026 heartbeat loop:
// storage.onChanged(settings) -> heartbeat -> updateSettings -> storage.onChanged ...
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { classifySettingsChange } from "../src/lib/settingsChanges.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const worker = readFileSync(join(root, "src", "background", "service-worker.ts"), "utf8");

const base = {
  activeAccountId: "a",
  accounts: [{ id: "a" }],
  pollIntervalMinutes: 5,
  anonymousUsageStats: true,
  warnAtPercent: 80,
  lastPingDay: "2026-12-05",
  installId: "x",
};

// Identical rewrite (Firefox fires onChanged for these): no work at all.
let c = classifySettingsChange(base, { ...base, accounts: [{ id: "a" }] });
assert.deepStrictEqual(c.changedKeys, []);
assert.strictEqual(c.refresh, false);
assert.strictEqual(c.reschedule, false);

// Bookkeeping-only write: no refresh, no reschedule.
c = classifySettingsChange(base, { ...base, lastPingDay: "2026-12-06" });
assert.strictEqual(c.refresh, false, "lastPingDay must not trigger refresh");
assert.strictEqual(c.reschedule, false, "lastPingDay must not reschedule/ping");

// Real user edits still work.
c = classifySettingsChange(base, { ...base, pollIntervalMinutes: 10 });
assert.strictEqual(c.reschedule, true);
assert.strictEqual(c.refresh, true);

c = classifySettingsChange(base, { ...base, anonymousUsageStats: false });
assert.strictEqual(c.reschedule, true);

c = classifySettingsChange(base, { ...base, warnAtPercent: 90 });
assert.strictEqual(c.refresh, true);
assert.strictEqual(c.reschedule, false);

c = classifySettingsChange(base, { ...base, activeAccountId: "b" });
assert.strictEqual(c.accountSwitched, true);
assert.strictEqual(c.refresh, true);

// First install (no old value) refreshes.
c = classifySettingsChange(undefined, base);
assert.strictEqual(c.refresh, true);

// Source guards: the heartbeat must not write `settings`, and must be throttled.
const heartbeat = worker.slice(worker.indexOf("async function sendUsageHeartbeat"));
const heartbeatBody = heartbeat.slice(0, heartbeat.indexOf("async function scheduleHeartbeatAlarm"));
assert(!heartbeatBody.includes("updateSettings"), "heartbeat must not write settings");
assert(heartbeatBody.includes("getLastPingAttemptAt"), "heartbeat must throttle on last attempt");
assert(worker.includes("classifySettingsChange"), "settings listener must classify changes");
assert(worker.includes("pingNow: false"), "settings listener must not ping immediately");

console.log("test-heartbeat-loop.mjs: OK");
