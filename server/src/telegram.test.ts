import assert from "node:assert/strict";
import test from "node:test";

import { TelegramResultNotifier } from "./telegram.js";

const sample = {
  id: "job-a", state: "SUCCESS", mode: "TRANSMIT", deviceType: "ITR_100L", fileCount: 1,
  validation: { total: 12, transferable: 12, rejected: 0 },
  transmission: { total: 12, succeeded: 12, failed: 0 },
  updatedAt: "2026-07-21T13:00:00.000Z", errorCode: "",
} as const;

test("기존 운영자 대화로 처리 결과만 보낸다", async () => {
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
  const notifier = new TelegramResultNotifier("test-bot-token", "test-chat", request);

  await notifier.sendResult(sample);
  assert.equal(requestedUrl, "https://api.telegram.org/bottest-bot-token/sendMessage");
  assert.equal(requestedBody.chat_id, "test-chat");
  assert.match(String(requestedBody.text), /✅ 공단 제출 완료/);
  assert.match(String(requestedBody.text), /전송 성공 12건 · 실패 0건/);
  assert.doesNotMatch(String(requestedBody.text), /문의|전화번호|차량번호/);
});

test("Telegram 오류 응답에서 Bot token을 예외 메시지로 노출하지 않음", async () => {
  const request: typeof fetch = async () => new Response("unauthorized", { status: 401 });
  const notifier = new TelegramResultNotifier("secret-token", "test-chat", request);

  await assert.rejects(
    notifier.sendResult(sample),
    (error: Error) => {
      assert.doesNotMatch(error.message, /secret-token/);
      assert.match(error.message, /HTTP 401/);
      return true;
    },
  );
});
