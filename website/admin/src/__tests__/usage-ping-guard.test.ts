import { describe, expect, it } from "vitest";
import {
  isPingBurst,
  PING_MIN_INTERVAL_SECONDS,
} from "../../functions/api/_shared/usage-ping-guard.js";
import { onRequestPost } from "../../functions/api/usage/ping.ts";

function memoryCache() {
  const store = new Map<string, Response>();
  return {
    store,
    async match(req: Request) {
      return store.get(req.url)?.clone();
    },
    async put(req: Request, res: Response) {
      store.set(req.url, res);
    },
  } as unknown as Cache & { store: Map<string, Response> };
}

function memoryKv() {
  const store = new Map<string, string>();
  return {
    store,
    get: async (k: string) => store.get(k) ?? null,
    put: async (k: string, v: string) => {
      store.set(k, v);
    },
  };
}

const installId = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";

describe("usage ping burst guard", () => {
  it("allows the first ping and flags an immediate repeat", async () => {
    const cache = memoryCache();
    expect(await isPingBurst(installId, { cache })).toBe(false);
    expect(await isPingBurst(installId, { cache })).toBe(true);
  });

  it("tracks installs independently", async () => {
    const cache = memoryCache();
    await isPingBurst(installId, { cache });
    expect(await isPingBurst("b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11", { cache })).toBe(false);
  });

  it("marker expires with the interval", async () => {
    const cache = memoryCache();
    await isPingBurst(installId, { cache });
    const marker = [...cache.store.values()][0];
    expect(marker.headers.get("Cache-Control")).toBe(`max-age=${PING_MIN_INTERVAL_SECONDS}`);
  });

  it("fails open when no cache is available", async () => {
    expect(await isPingBurst(installId, { cache: null })).toBe(false);
  });
});

describe("POST /api/usage/ping", () => {
  it("returns 429 for a looping client so it stops persisting state", async () => {
    const cache = memoryCache();
    const original = (globalThis as { caches?: unknown }).caches;
    (globalThis as { caches?: unknown }).caches = { default: cache };
    try {
      const env = { ADMIN_KV: memoryKv() };
      const ping = () =>
        onRequestPost({
          env,
          request: new Request("https://x/api/usage/ping", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ installId, os: "browser", host: "browser", version: "1.0.0" }),
          }),
        } as never);

      const first = await ping();
      const second = await ping();
      expect(first.status).toBe(200);
      expect(second.status).toBe(429);
      expect(second.headers.get("Retry-After")).toBe(String(PING_MIN_INTERVAL_SECONDS));
      expect(second.headers.get("Access-Control-Allow-Origin")).toBe("*");
    } finally {
      (globalThis as { caches?: unknown }).caches = original;
    }
  });
});
