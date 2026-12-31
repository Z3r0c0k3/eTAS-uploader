import assert from "node:assert/strict";
import test from "node:test";

import { loadConfig } from "./config.js";

const baseEnv: NodeJS.ProcessEnv = {
  ETAS_MASTER_KEY: "11".repeat(32),
  ETAS_PUBLIC_URL: "https://etas.test",
};

test("개인정보 처리 역할은 지원하는 운영 형태만 허용", () => {
  assert.throws(
    () => loadConfig({ ...baseEnv, ETAS_PROCESSING_ROLE: "임의의 처리 구조" }),
    /지원하는 한국어 표시값/,
  );
  assert.equal(
    loadConfig({ ...baseEnv, ETAS_PROCESSING_ROLE: "DIRECT_CONTROLLER" }).legal.processingRole,
    "DIRECT_CONTROLLER",
  );
  assert.equal(
    loadConfig({ ...baseEnv, ETAS_PROCESSING_ROLE: "운전자 또는 차주와 직접 이용계약" }).legal.processingRole,
    "DIRECT_CONTROLLER",
  );
});

test("처리 알림은 운영자 개인 대화로만 보내고 문의 수신 그룹은 재사용하지 않는다", () => {
  const env = { ...baseEnv, ETAS_TELEGRAM_BOT_TOKEN: "demo", ETAS_TELEGRAM_CHAT_ID: "-100" };
  assert.equal(loadConfig(env).telegram.resultChatId, undefined);
  assert.equal(loadConfig({ ...env, ETAS_TELEGRAM_CHAT_ID: "1" }).telegram.resultChatId, "1");
  assert.equal(loadConfig({ ...env, ETAS_TELEGRAM_RESULT_CHAT_ID: "2" }).telegram.resultChatId, "2");
  assert.throws(() => loadConfig({ ...env, ETAS_TELEGRAM_RESULT_CHAT_ID: "-100" }));
  assert.throws(() => loadConfig({ ...env, ETAS_FCM_PROJECT_ID: "not a project" }));
});

test("오류 보고 채널은 별도 지정해야 하며 처리 알림과 독립적으로 설정할 수 있다", () => {
  const token = { ...baseEnv, ETAS_TELEGRAM_BOT_TOKEN: "test" };
  assert.throws(() => loadConfig(token));
  assert.throws(() => loadConfig({ ...baseEnv, ETAS_TELEGRAM_ERROR_CHAT_ID: "-100123" }));
  assert.equal(loadConfig({ ...token, ETAS_TELEGRAM_CHAT_ID: "-100123" }).telegram.errorChatId, undefined);
  assert.equal(loadConfig({ ...token, ETAS_TELEGRAM_RESULT_CHAT_ID: "123" }).telegram.errorChatId, undefined);
  const { telegram } = loadConfig({ ...token, ETAS_TELEGRAM_ERROR_CHAT_ID: " -100123 " });
  assert.equal(telegram.resultChatId, undefined);
  assert.equal(telegram.errorChatId, "-100123");
});
