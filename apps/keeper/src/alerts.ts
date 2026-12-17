export type AlertSeverity = "ORACLE_HALT" | "THIN_POOL_REFUSAL" | "LOW_HF_WARNING" | "KEEPER_ERROR";

export interface AlertPayload {
  severity: AlertSeverity;
  key: string;
  message: string;
}

/**
 * Telegram alert dispatcher reading `TELEGRAM_BOT_TOKEN` & `TELEGRAM_CHAT_ID` from env.
 * Never logs secrets; silently no-ops if credentials are unset and deduplicates repeat alerts.
 */
export class TelegramAlerter {
  private readonly botToken: string;
  private readonly chatId: string;
  private readonly dedupWindowMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly lastSentAt = new Map<string, number>();

  constructor(opts?: {
    botToken?: string;
    chatId?: string;
    dedupWindowMs?: number;
    fetchImpl?: typeof fetch;
  }) {
    this.botToken = (opts?.botToken ?? process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
    this.chatId = (opts?.chatId ?? process.env.TELEGRAM_CHAT_ID ?? "").trim();
    this.dedupWindowMs = opts?.dedupWindowMs ?? 60_000;
    this.fetchImpl = opts?.fetchImpl ?? fetch;
  }

  get enabled(): boolean {
    return this.botToken.length > 0 && this.chatId.length > 0;
  }

  async send(payload: AlertPayload): Promise<{ sent: boolean; skippedReason?: string }> {
    const now = Date.now();
    const dedupKey = `${payload.severity}:${payload.key}`;
    const prev = this.lastSentAt.get(dedupKey);
    if (prev !== undefined && now - prev < this.dedupWindowMs) {
      return { sent: false, skippedReason: "deduped" };
    }
    if (!this.enabled) {
      return { sent: false, skippedReason: "not_configured" };
    }

    const text = `[Kyroos Keeper · ${payload.severity}] ${payload.message}`;
    const url = `https://api.telegram.org/bot${this.botToken}/sendMessage`;
    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: this.chatId,
        text,
        disable_web_page_preview: true,
      }),
    });
    if (!res.ok) {
      throw new Error(`Telegram API returned HTTP ${res.status}`);
    }
    this.lastSentAt.set(dedupKey, now);
    return { sent: true };
  }
}
