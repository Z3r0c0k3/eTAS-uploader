import assert from "node:assert/strict";
import test from "node:test";

import { TelegramResultNotifier, TelegramUploadErrorNotifier, type UploadErrorReport } from "./telegram.js";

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

const report: UploadErrorReport = {
  id: "test", deviceType: "GNC_2000", mode: "VALIDATE_ONLY", status: 0,
  failedAt: "2026-12-31T00:00:00.000Z", errorCode: "NETWORK_ERROR", fileCount: 1,
};

test("Telegram 문서 한도에 맞춰 큰 ZIP을 순서대로 나누고 누락 없이 전송", async () => {
  const threshold = 45 * 1024 * 1024;
  const backup = new Blob([new Uint8Array(threshold - 1), "abc"]);
  const parts: File[] = [];
  const captions: string[] = [];
  const notifier = new TelegramUploadErrorNotifier("test-token", "-100123", async (_url, init) => {
    assert.ok(init?.body instanceof FormData);
    const doc = init.body.get("document");
    assert.ok(doc instanceof File);
    parts.push(doc);
    captions.push(String(init.body.get("caption")));
    return Response.json({ ok: true });
  });
  await notifier.sendReport(report, backup);
  assert.deepEqual(parts.map(p => p.name), ["report-test.zip.001", "report-test.zip.002"]);
  assert.deepEqual(parts.map(p => p.size), [threshold, 2]);
  assert.equal(await parts[0].slice(-1).text(), "a");
  assert.equal(await parts[1].text(), "bc");
  assert.match(captions[0], /NETWORK_ERROR \(HTTP 응답 없음\)/);
  assert.match(captions[0], /1\/2$/);
  assert.match(captions[1], /2\/2$/);
});

test("Telegram 전송 중 예외와 오류 응답에서 채널 및 봇 토큰을 숨기고 실패 처리", async () => {
  const requests: Array<typeof fetch> = [
    async () => Response.json({ ok: false, description: "test-token" }),
    async () => Response.json({ ok: true }, { status: 500 }),
    async () => new Response("not json"),
    async () => { throw new Error("test-token -100123"); },
  ];
  for (const request of requests) {
    const notifier = new TelegramUploadErrorNotifier("test-token", "-100123", request);
    await assert.rejects(notifier.sendReport(report, new Blob(["data"])), (error: Error) => {
      assert.doesNotMatch(error.message, /test-token|-100123/);
      return true;
    });
  }
});
