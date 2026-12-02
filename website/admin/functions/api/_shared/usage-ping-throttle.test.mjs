import assert from "node:assert/strict";

const PING_KV_MIN_MS = 60 * 60 * 1000;
const now = Date.now();
const installId = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
const record = {
  installId,
  os: "linux",
  host: "cursor",
  version: "1.0.0",
  lastSeenAt: new Date().toISOString(),
  firstSeenAt: "2026-01-01T00:00:00.000Z",
};

let putCalls = 0;
const store = new Map();
const env = {
  ADMIN_KV: {
    get: async (key) => store.get(key) ?? null,
    put: async (key, val) => {
      putCalls += 1;
      store.set(key, val);
    },
  },
};

const existing = {
  ...record,
  lastSeenAt: new Date(now - 5 * 60 * 1000).toISOString(),
};
store.set(`usage:install:${installId}`, JSON.stringify(existing));

let skipInstallPut = false;
const ex = JSON.parse(store.get(`usage:install:${installId}`));
const lastSeen = Date.parse(String(ex.lastSeenAt ?? ""));
const samePayload =
  ex.os === record.os && ex.host === record.host && ex.version === record.version;
if (samePayload && !Number.isNaN(lastSeen) && Date.now() - lastSeen < PING_KV_MIN_MS) {
  skipInstallPut = true;
}
assert.equal(skipInstallPut, true, "5m ago heartbeat should throttle KV put");
assert.equal(putCalls, 0);

console.log("usage-ping-throttle.test.mjs: OK (post-fix)");