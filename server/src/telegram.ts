import { RetryLater } from "./result-delivery.js";
import type { InquiryRecord, SubmissionRecord } from "./domain.js";

export interface InquiryNotifier {
  sendInquiry(inquiry: InquiryRecord): Promise<void>;
}

export class TelegramInquiryNotifier implements InquiryNotifier {
  constructor(
    private readonly botToken: string,
    private readonly chatId: string,
    private readonly request: typeof fetch = fetch,
  ) {}

  async sendInquiry(inquiry: InquiryRecord): Promise<void> {
    await this.send(inquiryMessage(inquiry));
  }

  async sendResult(item: SubmissionRecord): Promise<void> {
    await this.send(resultMessage(item));
  }

  private async send(text: string) {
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

function inquiryMessage(inquiry: InquiryRecord): string {
  return [
    "[eTAS 새 문의]",
    "유형: 서비스 문의",
    `전화번호: ${inquiry.contact}`,
    `내용: ${inquiry.message || "없음"}`,
    `접수시각: ${inquiry.createdAt}`,
    `문의 ID: ${inquiry.id}`,
  ].join("\n");
}

function resultMessage(item: SubmissionRecord): string {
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
