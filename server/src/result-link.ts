const RESULT_ACTION = "https://etas.kotsa.or.kr/cs/linkapi/open.do";
const RESULT_FIELDS = [
  "secure_Key",
  "enterp_Code",
  "enterp_Name",
  "req_pageCode",
  "req_appCode",
] as const;

export interface ResultFormPayload {
  action: string;
  fields: Record<(typeof RESULT_FIELDS)[number], string>;
}

export function parseResultFormJson(value: string): ResultFormPayload {
  if (!value || Buffer.byteLength(value, "utf8") > 128 * 1024) {
    throw new Error("공단 결과 폼 데이터 크기가 올바르지 않습니다");
  }
  const parsed = JSON.parse(value) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("공단 결과 폼 데이터 형식이 올바르지 않습니다");
  }
  const record = parsed as Record<string, unknown>;
  if (record.action !== RESULT_ACTION) {
    throw new Error("공단 결과 폼 주소가 올바르지 않습니다");
  }
  if (!record.fields || typeof record.fields !== "object" || Array.isArray(record.fields)) {
    throw new Error("공단 결과 폼 필드가 올바르지 않습니다");
  }
  const source = record.fields as Record<string, unknown>;
  const fields = Object.fromEntries(
    RESULT_FIELDS.map((name) => {
      const field = source[name];
      if (typeof field !== "string" || !field || field.length > 4096) {
        throw new Error(`공단 결과 폼 필드가 올바르지 않습니다: ${name}`);
      }
      return [name, field];
    }),
  ) as ResultFormPayload["fields"];
  return { action: RESULT_ACTION, fields };
}

export function renderResultPostPage(payload: ResultFormPayload): string {
  const inputs = RESULT_FIELDS.map(
    (name) =>
      `<input type="hidden" name="${name}" value="${escapeHtml(payload.fields[name])}">`,
  ).join("");
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>공단 결과로 이동 중</title></head><body><form id="etas-result" method="POST" action="${escapeHtml(payload.action)}">${inputs}</form><script>document.getElementById("etas-result").submit();</script></body></html>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character]!;
  });
}
