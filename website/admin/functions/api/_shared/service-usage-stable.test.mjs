import assert from "node:assert/strict";
import {
  normalizeServiceUsageRecord,
  stableServiceUsageBody,
  writeServiceUsage,
} from "./service-usage.js";

assert.equal(
  stableServiceUsageBody({
    services: {},
    probes: {
      resend: { ok: true, configured: true, checkedAt: "2026-12-01T00:00:00.000Z" },
    },
    updatedAt: "2026-12-01T00:00:00.000Z",
  }),
  stableServiceUsageBody({
    services: {},
    probes: {
      resend: { ok: true, configured: true, checkedAt: "2026-12-02T12:00:00.000Z" },
    },
    updatedAt: "2026-12-02T12:00:00.000Z",
  }),
  "stable body ignores probe checkedAt and updatedAt"
);

let putCalls = 0;
const env = {
  ADMIN_KV: {
    async get(key) {
      return JSON.stringify(
        normalizeServiceUsageRecord({
          services: {},
          probes: { resend: { ok: true, configured: false, checkedAt: "old" } },
          updatedAt: "old",
        })
      );
    },
    async put() {
      putCalls += 1;
    },
  },
};

const record = normalizeServiceUsageRecord({
  services: {},
  probes: { resend: { ok: true, configured: false, checkedAt: "new" } },
});

const skipped = await writeServiceUsage(env, record);
assert.equal(skipped, true);
assert.equal(putCalls, 0, "unchanged stable probe body should skip KV put");

console.log("service-usage-stable.test.mjs: OK");