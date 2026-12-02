import {
  CRON_RUN_DEFAULTS,
  clampIntervalMinutes,
  isCronJobDue,
  mergeCronJobConfig,
  sanitizeCronRunMetaForClient,
} from "./cron-schedule.js";
import { putKvJsonIfChanged } from "./kv-put.js";

export const SERVICE_USAGE_SYNC_CONFIG_KEY = "integrations:service-usage-sync";

export const SERVICE_USAGE_SYNC_INTERVAL = { min: 15, max: 1440, default: 60 };

export const DEFAULT_SERVICE_USAGE_SYNC_CONFIG = {
  enabled: true,
  intervalMinutes: SERVICE_USAGE_SYNC_INTERVAL.default,
  ...CRON_RUN_DEFAULTS,
};

/**
 * @param {Record<string, unknown>} env
 */
export async function readServiceUsageSyncConfig(env) {
  if (!env.ADMIN_KV?.get) return { ...DEFAULT_SERVICE_USAGE_SYNC_CONFIG };
  try {
    const raw = await env.ADMIN_KV.get(SERVICE_USAGE_SYNC_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_SERVICE_USAGE_SYNC_CONFIG };
    return normalizeServiceUsageSyncConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SERVICE_USAGE_SYNC_CONFIG };
  }
}

/**
 * @param {Record<string, unknown>} parsed
 */
export function normalizeServiceUsageSyncConfig(parsed) {
  return {
    ...DEFAULT_SERVICE_USAGE_SYNC_CONFIG,
    ...parsed,
    enabled: parsed.enabled !== false,
    intervalMinutes: clampIntervalMinutes(
      parsed.intervalMinutes,
      SERVICE_USAGE_SYNC_INTERVAL.default,
      SERVICE_USAGE_SYNC_INTERVAL
    ),
  };
}

/**
 * @param {Record<string, unknown>} env
 * @param {Record<string, unknown>} patch
 */
export async function writeServiceUsageSyncConfig(env, patch) {
  const current = await readServiceUsageSyncConfig(env);
  const merged = mergeCronJobConfig(current, patch, {
    defaultInterval: SERVICE_USAGE_SYNC_INTERVAL.default,
    min: SERVICE_USAGE_SYNC_INTERVAL.min,
    max: SERVICE_USAGE_SYNC_INTERVAL.max,
  });
  if (!env.ADMIN_KV?.put) {
    throw new Error("ADMIN_KV binding not configured");
  }
  await putKvJsonIfChanged(env, SERVICE_USAGE_SYNC_CONFIG_KEY, merged);
  return merged;
}

export function isServiceUsageSyncDue(config, now = Date.now()) {
  return isCronJobDue(config, now);
}

export function sanitizeServiceUsageSyncForClient(config) {
  return sanitizeCronRunMetaForClient(config);
}