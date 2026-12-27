import type { InquiryRecord } from "./domain.js";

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
    const response = await this.request(
      `https://api.telegram.org/bot${this.botToken}/sendMessage`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat_id: this.chatId,
          text: inquiryMessage(inquiry),
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(10_000),
      },
    ).catch(() => {
      throw new Error("Telegram 문의 알림 전송에 실패했습니다");
    });

    if (!response.ok) {
      throw new Error(`Telegram 문의 알림 전송에 실패했습니다 (HTTP ${response.status})`);
    }
  }
}

function inquiryMessage(inquiry: InquiryRecord): string {
  const type = inquiry.type === "PURCHASE" ? "무료 제품 키 발급" : "서비스 문의";
  return [
    "[eTAS 새 문의]",
    `유형: ${type}`,
    `전화번호: ${inquiry.contact}`,
    `차량번호 뒤 4자리: ${inquiry.vehicleNumber}`,
    `내용: ${inquiry.message || "없음"}`,
    `접수시각: ${inquiry.createdAt}`,
    `문의 ID: ${inquiry.id}`,
  ].join("\n");
}
