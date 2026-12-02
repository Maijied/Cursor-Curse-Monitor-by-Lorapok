import { jsonResponse } from "../_shared/auth.js";
import { recordCronJobRun } from "../_shared/cron-schedule.js";
import { getMailTransportStatus } from "../_shared/mail.js";
import {
  isServiceUsageSyncDue,
  readServiceUsageSyncConfig,
  SERVICE_USAGE_SYNC_CONFIG_KEY,
} from "../_shared/service-usage-sync-config.js";
import { probeAndSyncServiceUsage } from "../_shared/service-usage.js";
import { verifyCronSecret } from "../_shared/stats-refresh.js";

/**
 * Cron — probe mail transports and persist service quota / availability snapshot in ADMIN_KV.
 * Respects Settings interval (default 60m); worker invokes every 15m.
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = verifyCronSecret(request, env);
  if (!auth.ok) {
    return jsonResponse(
      { error: auth.reason ?? "unauthorized" },
      auth.reason === "cron_secret_not_configured" ? 503 : 401
    );
  }

  const started = Date.now();
  const config = await readServiceUsageSyncConfig(env);
  if (!config.enabled) {
    return jsonResponse({ ok: true, skipped: true, reason: "disabled" });
  }
  if (!isServiceUsageSyncDue(config)) {
    return jsonResponse({
      ok: true,
      skipped: true,
      reason: "not_due",
      intervalMinutes: config.intervalMinutes,
    });
  }

  try {
    const mail = getMailTransportStatus(env);
    const snapshot = await probeAndSyncServiceUsage(env, {
      resendConfigured: mail.resendConfigured,
      relayBound: mail.relayBound,
      restConfigured: mail.restConfigured,
    });
    await recordCronJobRun(env, SERVICE_USAGE_SYNC_CONFIG_KEY, config, {
      ok: true,
      durationMs: Date.now() - started,
      triggeredBy: "cron",
    });
    return jsonResponse({ ok: true, ...snapshot });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Service usage sync failed";
    await recordCronJobRun(env, SERVICE_USAGE_SYNC_CONFIG_KEY, config, {
      ok: false,
      error: message,
      durationMs: Date.now() - started,
      triggeredBy: "cron",
    });
    return jsonResponse({ ok: false, error: message }, 502);
  }
}

export async function onRequestGet() {
  return jsonResponse({ error: "Use POST with cron secret" }, 405);
}