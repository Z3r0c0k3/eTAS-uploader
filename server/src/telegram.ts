import { RetryLater } from "./result-delivery.js";
import { setTimeout as delay } from "node:timers/promises";
import type { DeviceType, SubmissionRecord, SubmitMode } from "./domain.js";

export class TelegramResultNotifier {
  constructor(
    private readonly botToken: string,
    private readonly chatId: string,
    private readonly request: typeof fetch = fetch,
  ) {}

  async sendResult(item: ResultSummary): Promise<void> {
    const text = resultMessage(item);
    const response = await this.request(
      `https://api.telegram.org/bot${this.botToken}/sendMessage`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat_id: this.chatId,
          text,
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
      },
    ).catch(() => {
      throw new Error("Telegram 알림 전송에 실패했습니다");
    });

    const body = await response.json().catch(() => null) as {ok?: boolean; parameters?: {retry_after?: number}} | null;
    const retry = body?.parameters?.retry_after;
    if (response.status === 429 && retry && Number.isFinite(retry)) throw new RetryLater(retry * 1000);
    if (!response.ok || body?.ok !== true) {
      throw new Error(`Telegram 알림 전송에 실패했습니다 (HTTP ${response.status})`);
    }
  }
}

type ResultSummary = Pick<SubmissionRecord, "id" | "mode" | "state" | "deviceType" | "fileCount"
  | "updatedAt" | "validation" | "transmission" | "errorCode">;

function resultMessage(item: ResultSummary): string {
  const validationOnly = item.mode === "VALIDATE_ONLY";
  const failed = item.state === "FAILED" || item.state === "STALLED";
  const title = item.state === "STALLED" ? "⚠️ 처리 중단 · 제출 여부 확인 필요"
    : failed ? (validationOnly ? "❌ 검사 실패" : "❌ 공단 제출 실패")
    : validationOnly || item.state === "READY_TO_TRANSMIT" ? "🔎 검사 완료 · 공단 미제출"
    : "✅ 공단 제출 완료";
  const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0 ? String(value) : "미확인";
  const time = new Date(item.updatedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", hour12: false });
  const { total, rejected, transferable } = item.validation;
  const lines = [
    title,
    `${time} (KST) · ${item.deviceType.replaceAll("_", "-")} · 원본 ${item.fileCount}개`,
    `검사 ${count(total)}건 · 전송 가능 ${count(transferable)}건 · 제외 ${count(rejected)}건`,
  ];
  if (!validationOnly) {
    lines.push(`전송 성공 ${count(item.transmission.succeeded)}건 · 실패 ${count(item.transmission.failed)}건`);
  }
  if (failed || Number(item.transmission.failed) > 0 || Number(rejected) > 0) {
    if (/^[A-Z][A-Z0-9_]{1,60}$/.test(item.errorCode)) lines.push(`오류 코드 ${item.errorCode}`);
    lines.push(validationOnly ? "검사 내역과 원본 파일 형식을 확인하세요."
      : "재제출 전에 공단에서 이미 처리된 기록이 있는지 확인하세요.");
  }
  // Never forward filenames, aliases, account names, raw agent errors or result URLs.
  lines.push(`접수 ID ${item.id}`);
  return lines.join("\n");
}

export interface UploadErrorReport {
  id: string;
  deviceType: DeviceType;
  mode: SubmitMode;
  failedAt: string;
  errorCode: string;
  status: number;
  appVersion?: string;
  fileCount: number;
}

export interface UploadErrorNotifier {
  sendReport(report: UploadErrorReport, backup: Blob): Promise<void>;
}

// Telegram sendDocument allows up to 50 MB per document.
const PART_BYTES = 45 * 1024 * 1024;

export class TelegramUploadErrorNotifier implements UploadErrorNotifier {
  constructor(
    private readonly botToken: string,
    private readonly chatId: string,
    private readonly request: typeof fetch = fetch,
  ) {}

  async sendReport(report: UploadErrorReport, backup: Blob): Promise<void> {
    if (!backup.size) throw new Error("오류 보고에 첨부할 백업이 비어 있습니다");
    const count = Math.ceil(backup.size / PART_BYTES);
    const caption = [
      "[eTAS 업로드 오류]",
      `보고 ID: ${report.id}`,
      `오류 발생: ${report.failedAt}`,
      `오류 코드: ${report.errorCode} (${report.status ? "HTTP " + report.status : "HTTP 응답 없음"})`,
      `장치: ${report.deviceType} · ${report.mode} · ${report.fileCount}개`,
      `앱 버전: ${report.appVersion ?? "미상"}`,
    ];
    for (let index = 0; index < count; index++) {
      if (index) await delay(1_000);
      const form = new FormData();
      const suffix = count === 1 ? "" : "." + String(index + 1).padStart(3, "0");
      const part = count === 1 ? backup : backup.slice(index * PART_BYTES, (index + 1) * PART_BYTES);
      form.append("chat_id", this.chatId);
      form.append("caption", [...caption, `백업: ${index + 1}/${count}`].join("\n"));
      form.append("document", part, `report-${report.id}.zip${suffix}`);
      // Never propagate the Bot API URL or response body into logs or error messages.
      try {
        const response = await this.request(`https://api.telegram.org/bot${this.botToken}/sendDocument`, {
          method: "POST", body: form, redirect: "error", signal: AbortSignal.timeout(120_000),
        });
        const result = await response.json() as { ok?: boolean };
        if (!response.ok || result.ok !== true) throw new Error();
      } catch {
        throw new Error("Telegram 오류 보고 전송에 실패했습니다");
      }
    }
  }
}
