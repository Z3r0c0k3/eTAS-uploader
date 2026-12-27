import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { SecretBox } from "./crypto.js";
import { AppDatabase } from "./database.js";
import type { SubmissionRecord, SubmitMode } from "./domain.js";
import { FirebaseSender, ResultDelivery, RetryLater } from "./result-delivery.js";
import { TelegramInquiryNotifier } from "./telegram.js";

const encrypted = new SecretBox(Buffer.alloc(32, 3));
const fixtureToken = "fake-installation-identifier";

function fixture(t: TestContext) {
  const dir = mkdtempSync(path.join(tmpdir(), "etas-outbox-"));
  const file = path.join(dir, "test.sqlite");
  const db = new AppDatabase(file);
  t.after(() => {
    db.close();
    rmSync(dir, { force: true, recursive: true });
  });
  const user = db.createAppUser({ username: "mock-user", passwordHash: "fixture" });
  const device = db.startAppSession(user.id, "fixture", "session")!;
  db.results.register(device.id, "session", fixtureToken, encrypted);
  db.createAccount({
    id: "account", deviceId: device.id, alias: "private-alias", etasUser: "private-name",
    deviceType: "ECO_DTG_1000", passwordCipher: "private-password",
  });
  function add(id: string, mode: SubmitMode = "TRANSMIT") {
    db.createSubmission({
      id, deviceId: device.id, accountId: "account", originalFileName: "private-file.DTR",
      remoteFileName: "placeholder.DTR", storedPath: "test", size: 1, sha256: "hash", mode,
    });
  }
  return { db, device, user, add, file };
}

test("상태 변경과 알림 예약이 함께 저장된다. 재시작·중복 응답·알림 재시도에도 제출 상태 유지", async t => {
  const { db, file, add } = fixture(t);
  add("a");
  db.applyAgentReply("a", { state: "QUEUED" });
  db.applyAgentReply("a", { state: "TRANSMITTING" });
  assert.equal(db.results.claim("telegram", Date.now()), undefined);
  db.applyAgentReply("a", { state: "SUCCESS" });
  db.applyAgentReply("a", { state: "SUCCESS" });
  const reopened = new AppDatabase(file);
  try {
    let calls = 0;
    const push: string[][] = [];
    const warnings: string[] = [];
    const service = new ResultDelivery(reopened, encrypted, {
      telegram: async () => { if (++calls === 1) throw new Error("secret never log"); },
      push: { send: async (...args) => { push.push(args); return "sent"; } },
    }, (msg, data) => warnings.push(msg + JSON.stringify(data)));
    await Promise.all([service.runOnce(0), service.runOnce(0)]);
    assert.equal(calls, 1);
    assert.deepEqual(push, [[fixtureToken, "a", "success"]]);
    assert.equal(warnings.length, 1);
    assert.doesNotMatch(warnings[0], /secret never log/);
    await service.runOnce(4999);
    assert.equal(calls, 1);
    await service.runOnce(5000);
    await service.runOnce(1000000);
    assert.equal(calls, 2);
    assert.equal(push.length, 1);
    assert.equal(db.getSubmission("a")?.state, "SUCCESS");
  } finally {
    reopened.close();
  }
});

test("검사 전용 결과는 운영자에게만, 중단·실패·입력 만료는 양쪽에 전달", async t => {
  const { db, add } = fixture(t);
  const telegram: string[] = [];
  const push: string[] = [];
  const delivery = new ResultDelivery(db, encrypted, {
    telegram: async item => { telegram.push(item.id + "-" + item.state); },
    push: { send: async (_, id, outcome) => { push.push(id + "-" + outcome); return "sent"; } },
  });
  add("check", "VALIDATE_ONLY");
  db.applyAgentReply("check", { state: "READY_TO_TRANSMIT" });
  add("invalid", "VALIDATE_ONLY");
  db.applyAgentReply("invalid", { state: "FAILED" });
  add("stalled");
  db.applyAgentReply("stalled", { state: "STALLED" });
  add("fail");
  db.applyAgentReply("fail", { state: "FAILED" });
  add("expired");
  db.markSubmissionInputDeleted("expired", true);
  for (let i = 0; i < 6; i++) await delivery.runOnce();
  assert.deepEqual(telegram, ["check-READY_TO_TRANSMIT", "invalid-FAILED", "stalled-STALLED", "fail-FAILED", "expired-FAILED"]);
  assert.deepEqual(push, ["stalled-failure", "fail-failure", "expired-failure"]);
});

test("교체된 세션이나 회수된 사용자에게는 대기 중이던 푸시를 보내지 않는다", async t => {
  const { db, user, device, add } = fixture(t);
  add("first");
  db.applyAgentReply("first", { state: "FAILED" });
  db.startAppSession(user.id, "fixture", "next");
  db.results.register(device.id, "next", "other-installation", encrypted);
  const calls: string[] = [];
  const delivery = new ResultDelivery(db, encrypted, {
    push: { send: async token => { calls.push(token); return "unregistered"; } },
  });
  await delivery.runOnce();
  assert.deepEqual(calls, []);
  add("second");
  db.applyAgentReply("second", { state: "SUCCESS" });
  await delivery.runOnce();
  assert.deepEqual(calls, ["other-installation"]);
  assert.equal(db.results.target(device.id, "next", encrypted), undefined);
  db.results.register(device.id, "next", "new", encrypted);
  add("third");
  db.applyAgentReply("third", { state: "FAILED" });
  db.updateAppUser(user.id, { active: false });
  await delivery.runOnce();
  assert.deepEqual(calls, ["other-installation"]);
});

test("공단 조회 지연과 오류는 알림을 막지 않고 조회 결과는 제출자에게만 보존", async t => {
  const { db, add, device } = fixture(t);
  add("official");
  const form = JSON.stringify({
    action: "https://etas.kotsa.or.kr/cs/linkapi/open.do",
    fields: { secure_Key: "fake", enterp_Code: "example", enterp_Name: "demo", req_pageCode: "page", req_appCode: "app" },
  });
  db.saveResultLink({ submissionId: "official", tokenHash: "key", payloadCipher: encrypted.encrypt(form),
    expiresAt: new Date(Date.now() + 60_000).toISOString() });
  const item = db.applyAgentReply("official", { state: "SUCCESS", transmission: { result_url: "private-url" } });
  const result = () => db.results.official(item, encrypted);
  assert.equal(result().status, "pending");
  let calls = 0;
  let notifications = 0;
  const rows = [[{ label: "전송완료", value: "12건" }]];
  const delivery = new ResultDelivery(db, encrypted, {
    telegram: async () => { notifications++; },
    official: async () => ++calls === 1 ? [] : rows,
  });
  await delivery.runOnce(100);
  assert.equal(result().status, "pending");
  assert.equal(notifications, 1);
  await delivery.runOnce(5100);
  assert.deepEqual(result().rows, rows);
  assert.equal(result().status, "available");
  assert.equal(notifications, 1);
  assert.equal(db.deleteDeviceData(device.id), true);
  assert.equal(result().status, "expired");
});

test("분석 중인 공단 내역만 다시 조회하며 알림은 한 번만 전송", async t => {
  const { db, add } = fixture(t);
  add("progress");
  const form = JSON.stringify({
    action: "https://etas.kotsa.or.kr/cs/linkapi/open.do",
    fields: { secure_Key: "fake", enterp_Code: "example", enterp_Name: "demo", req_pageCode: "page", req_appCode: "app" },
  });
  db.saveResultLink({ submissionId: "progress", tokenHash: "key", payloadCipher: encrypted.encrypt(form),
    expiresAt: new Date(Date.now() + 60_000).toISOString() });
  const item = db.applyAgentReply("progress", { state: "SUCCESS" });
  let calls = 0;
  let messages = 0;
  const delivery = new ResultDelivery(db, encrypted, {
    telegram: async () => { messages++; },
    push: { send: async () => { messages++; return "sent"; } },
    official: async () => [[{ label: "분석상태", value: ++calls === 1 ? "분석중" : "분석완료" }]],
  });
  await delivery.runOnce(0);
  assert.equal(db.results.official(item, encrypted).status, "pending");
  await delivery.runOnce(9999);
  assert.equal(calls, 1);
  await delivery.runOnce(10000);
  const report = db.results.official(item, encrypted);
  assert.equal(report.status, "available");
  assert.equal(report.rows[0][0].value, "분석완료");
  await delivery.runOnce(200000);
  assert.equal(calls, 2);
  assert.equal(messages, 2);
  assert.equal(db.getSubmission(item.id)?.state, "SUCCESS");
});

test("텔레그램에는 접수 식별자와 건수·오류 코드만 포함하고 429의 재시도 시간을 따른다", async t => {
  const { db, add } = fixture(t);
  add("report");
  const item: SubmissionRecord = db.applyAgentReply("report", {
    state: "FAILED", error_code: "ETAS_TRANSMIT_INSUFFICIENT_SUCCESS", error_message: "private-user-path",
    validation: { total: 4, transferable: 3, rejected: 1 },
    transmission: { succeeded: 2, failed: 1, raw_status: "private-raw", result_url: "private-link" },
  });
  let message = "";
  const bot = new TelegramInquiryNotifier("test-bot", "1", async (_, init) => {
    message = JSON.parse(String(init?.body)).text;
    return Response.json({ ok: false, parameters: { retry_after: 19 } }, {status: 429});
  });
  await assert.rejects(bot.sendResult(item), (e: unknown) => e instanceof RetryLater && e.delayMs === 19000);
  assert.match(message, /❌ 공단 제출 실패/);
  assert.match(message, /접수 ID report/);
  assert.match(message, /ETAS_TRANSMIT_INSUFFICIENT_SUCCESS/);
  assert.match(message, /전송 성공 2건 · 실패 1건/);
  assert.doesNotMatch(message, /private|mock-user|secure_Key|https:/);
});

test("Firebase HTTP v1에는 대상과 접수 ID·결과만 전송한다", async () => {
  let payload: Record<string, unknown> = {};
  const fcm = new FirebaseSender("example-project", { getAccessToken: async () => "mock" }, async (url, init) => {
    assert.equal(url, "https://fcm.googleapis.com/v1/projects/example-project/messages:send");
    payload = JSON.parse(String(init?.body));
    return Response.json({ name: "projects/example-project/messages/test" });
  });
  assert.equal(await fcm.send(fixtureToken, "opaque-job", "success"), "sent");
  assert.deepEqual(payload, { message: {
    token: fixtureToken, data: { submissionId: "opaque-job", outcome: "success" },
    android: { priority: "high", ttl: "86400s", restrictedPackageName: "kr.zerocoke.etasuploader" },
  } });
});
