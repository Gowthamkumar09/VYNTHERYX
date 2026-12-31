import { logEvent } from '../observability.js';
import {
  assertPublicWebUrl,
  fetchPublicUrl,
  readResponseTextCapped,
  type HostResolver,
} from '../security/ssrf.js';
import { redactSecrets } from '../security/validation.js';

/**
 * Opt-in failure alert webhook (#77). Disabled unless the operator sets
 * VYNTHERYX_ALERT_WEBHOOK_URL (Slack/Discord/generic JSON receiver).
 * The URL is operator-supplied, so it still goes through the SSRF gate,
 * redirects are not followed, the body is secret-redacted and capped,
 * and alerting never throws into the failing path. A per-event cooldown
 * stops a crash loop from spamming the receiver. Workflow failures
 * outside this process (GitHub Actions) cannot be seen from here.
 */
export interface FailureAlertResult {
  sent: boolean;
  reason: 'sent' | 'not-configured' | 'cooldown' | 'rejected' | 'error';
  status?: number;
}

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export class FailureAlerter {
  private readonly lastSentAt = new Map<string, number>();

  constructor(
    private readonly webhookUrl: string,
    private readonly cooldownMs = 15 * 60 * 1000,
    private readonly fetchFn?: FetchFn,
    private readonly resolve?: HostResolver,
  ) {}

  get configured(): boolean {
    return this.webhookUrl.trim().length > 0;
  }

  async notify(event: string, summary: string, detail = ''): Promise<FailureAlertResult> {
    if (!this.configured) return { sent: false, reason: 'not-configured' };
    const now = Date.now();
    if (now - (this.lastSentAt.get(event) ?? 0) < this.cooldownMs) {
      return { sent: false, reason: 'cooldown' };
    }
    this.lastSentAt.set(event, now);
    try {
      const url = await assertPublicWebUrl(this.webhookUrl.trim(), this.resolve);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);
      try {
        const init: RequestInit = {
          method: 'POST',
          redirect: 'manual',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            service: 'vyntheryx-api',
            event,
            summary: redactSecrets(summary).slice(0, 300),
            detail: redactSecrets(detail).slice(0, 1000),
            timestamp: new Date().toISOString(),
          }),
        };
        // Default path is DNS-pinned (no re-resolution TOCTOU); an
        // injected fetchFn is a test seam only.
        const res = this.fetchFn
          ? await this.fetchFn(url.toString(), init)
          : (await fetchPublicUrl(url.toString(), init, { resolve: this.resolve, maxRedirects: 0 })).res;
        await readResponseTextCapped(res, 16_384).catch(() => undefined);
        if (res.status >= 200 && res.status < 300) {
          return { sent: true, reason: 'sent', status: res.status };
        }
        logEvent('warn', 'failure_alert_rejected', { alertEvent: event, status: res.status });
        return { sent: false, reason: 'rejected', status: res.status };
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      logEvent('warn', 'failure_alert_error', {
        alertEvent: event,
        error: err instanceof Error ? err.message : String(err),
      });
      return { sent: false, reason: 'error' };
    }
  }
}
