/**
 * Burst guard for POST /api/usage/ping.
 *
 * Legit clients heartbeat every ~4 minutes. A client that pings again within
 * PING_MIN_INTERVAL_SECONDS is in a retry/feedback loop; answer 429 so the
 * client sees `!res.ok` and stops (both the IDE and browser extensions only
 * persist state on a 2xx, which is what breaks a storage-change loop).
 *
 * Uses the per-colo Cache API, not KV: it has no daily quota, so a runaway
 * client cannot exhaust KV reads/writes either. A cache miss (e.g. a client
 * hopping colos) just lets one extra ping through, which is harmless.
 */

export const PING_MIN_INTERVAL_SECONDS = 60;

const GUARD_ORIGIN = "https://usage-ping-guard.internal";

function guardKey(installId) {
  return new Request(`${GUARD_ORIGIN}/${encodeURIComponent(installId)}`, { method: "GET" });
}

function defaultCache() {
  try {
    return globalThis.caches?.default ?? null;
  } catch {
    return null;
  }
}

/**
 * @param {string} installId normalized install id
 * @param {{ cache?: Cache | null, waitUntil?: (p: Promise<unknown>) => void }} [opts]
 * @returns {Promise<boolean>} true when this ping should be rejected as a burst
 */
export async function isPingBurst(installId, opts = {}) {
  const cache = opts.cache === undefined ? defaultCache() : opts.cache;
  if (!cache || !installId) return false;

  const key = guardKey(installId);
  try {
    if (await cache.match(key)) return true;
  } catch {
    return false;
  }

  const marker = new Response("1", {
    headers: { "Cache-Control": `max-age=${PING_MIN_INTERVAL_SECONDS}` },
  });
  const put = cache.put(key, marker).catch(() => undefined);
  if (opts.waitUntil) opts.waitUntil(put);
  else await put;
  return false;
}
