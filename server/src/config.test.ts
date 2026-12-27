import assert from "node:assert/strict";
import test from "node:test";

import { loadConfig } from "./config.js";

const baseEnv: NodeJS.ProcessEnv = {
  ETAS_BOOTSTRAP_KEY: "bootstrap-test",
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
