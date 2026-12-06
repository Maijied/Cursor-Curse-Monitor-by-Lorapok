import { jsonResponse } from "../_shared/auth.js";
import { putKvJsonSafe } from "../_shared/kv-put.js";
import { isPingBurst, PING_MIN_INTERVAL_SECONDS } from "../_shared/usage-ping-guard.js";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const INSTALLS_PREFIX = "usage:install:";
const INSTALLS_INDEX_KEY = "usage:installs:index";
/** Minimum spacing between KV lastSeen writes (heartbeat is ~4m client-side). */
const PING_KV_MIN_MS = 60 * 60 * 1000;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeInstallId(value) {
  const id = String(value ?? "").trim();
  if (!UUID_RE.test(id)) return null;
  return id.toLowerCase();
}

function normalizeOs(value) {
  const os = String(value ?? "").trim().toLowerCase().slice(0, 32);
  if (!os) return "unknown";
  return os;
}

function normalizeHost(value) {
  const host = String(value ?? "").trim().toLowerCase();
  if (host === "cursor" || host === "vscode") return host;
  return "unknown";
}

function normalizeVersion(value) {
  return String(value ?? "").trim().slice(0, 32) || "unknown";
}

async function readIndex(env) {
  if (!env.ADMIN_KV?.get) return [];
  try {
    const raw = await env.ADMIN_KV.get(INSTALLS_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeIndex(env, ids) {
  if (!env.ADMIN_KV?.put) return;
  const trimmed = ids.slice(-50_000);
  await putKvJsonSafe(env, INSTALLS_INDEX_KEY, trimmed);
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON" }, 400, CORS_HEADERS);
  }

  const installId = normalizeInstallId(body?.installId);
  if (!installId) {
    return jsonResponse({ error: "installId must be a UUID" }, 400, CORS_HEADERS);
  }

  if (await isPingBurst(installId, { waitUntil: context.waitUntil?.bind(context) })) {
    return jsonResponse(
      { error: "Too many pings", retryAfterSeconds: PING_MIN_INTERVAL_SECONDS },
      429,
      { ...CORS_HEADERS, "Retry-After": String(PING_MIN_INTERVAL_SECONDS) }
    );
  }

  if (!env.ADMIN_KV?.put || !env.ADMIN_KV?.get) {
    return jsonResponse({ error: "ADMIN_KV binding not configured" }, 503, CORS_HEADERS);
  }

  const now = new Date().toISOString();
  const record = {
    installId,
    os: normalizeOs(body?.os),
    host: normalizeHost(body?.host),
    version: normalizeVersion(body?.version),
    lastSeenAt: now,
    firstSeenAt: now,
  };

  const key = `${INSTALLS_PREFIX}${installId}`;
  try {
    const existingRaw = await env.ADMIN_KV.get(key);
    let skipInstallPut = false;
    if (existingRaw) {
      const existing = JSON.parse(existingRaw);
      record.firstSeenAt = existing.firstSeenAt || now;
      const lastSeen = Date.parse(String(existing.lastSeenAt ?? ""));
      const samePayload =
        existing.os === record.os &&
        existing.host === record.host &&
        existing.version === record.version;
      if (
        samePayload &&
        !Number.isNaN(lastSeen) &&
        Date.now() - lastSeen < PING_KV_MIN_MS
      ) {
        skipInstallPut = true;
      }
    }
    if (!skipInstallPut) {
      await putKvJsonSafe(env, key, record, { skipIfUnchanged: true });
    }

    const index = await readIndex(env);
    if (!index.includes(installId)) {
      index.push(installId);
      await writeIndex(env, index);
    }
  } catch (err) {
    console.error("usage ping failed", err);
    return jsonResponse({ ok: true, degraded: true }, 200, CORS_HEADERS);
  }

  return jsonResponse({ ok: true }, 200, CORS_HEADERS);
}
