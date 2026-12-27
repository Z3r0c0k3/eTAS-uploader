import assert from "node:assert/strict";
import test from "node:test";

import { TelegramInquiryNotifier } from "./telegram.js";

test("Telegram Bot API로 전화번호와 차량번호가 포함된 문의 알림을 전송", async () => {
  let requestedUrl = "";
  let requestedBody: Record<string, unknown> = {};
  const request: typeof fetch = async (input, init) => {
    requestedUrl = String(input);
    requestedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const notifier = new TelegramInquiryNotifier("test-bot-token", "test-chat", request);

  await notifier.sendInquiry({
    id: "inquiry-1",
    type: "SUPPORT",
    contact: "01000000000",
    vehicleNumber: "1234",
    message: "업로드 오류 문의",
    createdAt: "2026-07-21T13:00:00.000Z",
  });

  assert.equal(requestedUrl, "https://api.telegram.org/bottest-bot-token/sendMessage");
  assert.equal(requestedBody.chat_id, "test-chat");
  assert.match(String(requestedBody.text), /전화번호: 01000000000/);
  assert.match(String(requestedBody.text), /차량번호 뒤 4자리: 1234/);
  assert.match(String(requestedBody.text), /업로드 오류 문의/);
});

test("Telegram 오류 응답에서 Bot token을 예외 메시지로 노출하지 않음", async () => {
  const request: typeof fetch = async () => new Response("unauthorized", { status: 401 });
  const notifier = new TelegramInquiryNotifier("secret-token", "test-chat", request);

  await assert.rejects(
    notifier.sendInquiry({
      id: "inquiry-2",
      type: "PURCHASE",
      contact: "01000000000",
      vehicleNumber: "1234",
      message: "",
      createdAt: "2026-07-21T13:00:00.000Z",
    }),
    (error: Error) => {
      assert.doesNotMatch(error.message, /secret-token/);
      assert.match(error.message, /HTTP 401/);
      return true;
    },
  );
});
