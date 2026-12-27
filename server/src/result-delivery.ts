import { GoogleAuth } from "google-auth-library";
import type { SecretBox } from "./crypto.js";
import type { AppDatabase } from "./database.js";
import { TERMINAL_STATES, type SubmissionRecord } from "./domain.js";
import { fetchOfficialResult, processingOfficialResult } from "./official-result.js";
import { parseResultFormJson } from "./result-link.js";
import type { Channel, ResultTask } from "./result-store.js";

export interface PushSender {
  send(token: string, id: string, outcome: "success" | "failure"): Promise<"sent" | "unregistered">;
}

export interface ResultServices {
  telegram?: (submission: SubmissionRecord) => Promise<void>;
  push?: PushSender;
  official?: typeof fetchOfficialResult;
}

export class FirebaseSender implements PushSender {
  constructor(
    private readonly project: string,
    private readonly auth: { getAccessToken(): Promise<string | null | undefined> } =
      new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/firebase.messaging"] }),
    private readonly request: typeof fetch = fetch,
  ) {}

  async send(token: string, id: string, outcome: "success" | "failure") {
    const access = await this.auth.getAccessToken();
    if (!access) throw new Error("FCM 인증 정보를 확인해주세요");
    const response = await this.request(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(this.project)}/messages:send`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${access}`, "content-type": "application/json" },
        body: JSON.stringify({
          message: {
            token,
            // No user information, documents, error text or access credentials on the push channel.
            data: { submissionId: id, outcome },
            android: { priority: "high", ttl: "86400s", restrictedPackageName: "kr.zerocoke.etasuploader" },
          },
        }),
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
      },
    );
    const body = await response.json() as { name?: string; error?: { details?: {errorCode?: string}[] } };
    if (response.ok && body.name) return "sent" as const;
    if (body.error?.details?.some(detail => detail.errorCode === "UNREGISTERED")) {
      return "unregistered" as const;
    }
    throw new Error("FCM 전송 실패");
  }
}

export class RetryLater extends Error {
  constructor(readonly delayMs: number) { super("알림 전송을 잠시 후 다시 시도합니다."); }
}

type Log = (message: string, context: Record<string, unknown>) => void;
const REPORT_ATTEMPTS = 5;
const CHANNELS: Channel[] = ["telegram", "push", "official"];

// Each destination has a separate consumer. A slow website or a Telegram outage must
// never delay an upload, mark it failed, or cause the agent to submit it again.
export class ResultDelivery {
  private timer?: NodeJS.Timeout;
  private readonly running = new Map<Channel, Promise<void>>();
  private telegramPausedUntil = 0;

  constructor(
    private readonly database: AppDatabase,
    private readonly secrets: SecretBox,
    private readonly services: ResultServices,
    private readonly warn: Log = () => undefined,
  ) {}

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.runOnce(), 1100);
    this.timer.unref();
    void this.runOnce();
  }

  async stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    await Promise.all(this.running.values());
  }

  async runOnce(now = Date.now()): Promise<void> {
    for (const channel of CHANNELS) {
      if (this.running.has(channel) || (channel === "telegram" && now < this.telegramPausedUntil)) continue;
      const job = this.deliverNext(channel, now)
        .catch(() => this.warn("결과 처리 대기열 확인 실패", { channel }))
        .finally(() => this.running.delete(channel));
      this.running.set(channel, job);
    }
    await Promise.all(this.running.values());
  }

  private async deliverNext(channel: Channel, now: number) {
    const store = this.database.results;
    const task = store.claim(channel, now);
    if (!task) return;
    try {
      const item = this.database.getSubmission(task.submissionId);
      const sent = item && TERMINAL_STATES.includes(item.state) && await this.send(task, item);
      if (sent === "pending") {
        store.finish(task, "open", now + 10_000 * 2 ** (task.attempts - 1));
        return;
      }
      store.finish(task, sent ? "done" : "skipped");
    } catch (error) {
      const backoff = Math.min(3_600_000, 5000 * 2 ** Math.min(task.attempts - 1, 10));
      const delay = error instanceof RetryLater ? Math.max(backoff, error.delayMs) : backoff;
      if (channel === "telegram" && error instanceof RetryLater) this.telegramPausedUntil = now + delay;
      const retry = task.attempts < (channel === "official" ? REPORT_ATTEMPTS : 30);
      store.finish(task, retry ? "open" : "failed", retry ? now + delay : 0);
      // Transport exceptions can include tokens, post data, or phone numbers.
      this.warn(retry ? "결과 처리 재시도 예정" : "결과 처리 재시도 종료", {
        channel, submissionId: task.submissionId, attempt: task.attempts,
      });
    }
  }

  private async send(task: ResultTask, item: SubmissionRecord): Promise<boolean | "pending"> {
    const store = this.database.results;
    switch (task.channel) {
      case "telegram": {
        if (!this.services.telegram) return false;
        await this.services.telegram(item);
        return true;
      }
      case "push": {
        if (!this.services.push || !task.session || item.mode !== "TRANSMIT") return false;
        const token = store.target(item.deviceId, task.session, this.secrets);
        if (!token) return false;
        const status = await this.services.push.send(token, item.id, item.state === "SUCCESS" ? "success" : "failure");
        if (status === "unregistered") store.removeRegistration(item.deviceId, task.session, token);
        return status === "sent";
      }
      case "official": {
        const encrypted = store.form(item.id);
        if (!encrypted || item.mode !== "TRANSMIT" || item.state !== "SUCCESS") return false;
        const payload = parseResultFormJson(this.secrets.decrypt(encrypted));
        const rows = await (this.services.official ?? fetchOfficialResult)(payload, item);
        if (!rows.length) throw new Error("공단 결과 미확인");
        store.saveOfficial(item.id, this.secrets.encrypt(JSON.stringify(rows)));
        // Keep the last matched snapshot if a later lookup fails or the portal session expires.
        if (task.attempts < REPORT_ATTEMPTS && processingOfficialResult(rows)) return "pending";
        return true;
      }
    }
  }
}
