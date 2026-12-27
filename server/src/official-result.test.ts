import assert from "node:assert/strict";
import { test } from "node:test";

import { fetchOfficialResult } from "./official-result.js";
import type { ResultFormPayload } from "./result-link.js";

const form: ResultFormPayload = {
  action: "https://etas.kotsa.or.kr/cs/linkapi/open.do",
  fields: {
    secure_Key: "test token & only",
    enterp_Code: "0000000000",
    enterp_Name: "가상운수",
    req_pageCode: "result",
    req_appCode: "client",
  },
};
const submission = {
  createdAt: "2026-12-04T14:59:52.000Z",
  updatedAt: "2026-12-04T15:00:32.000Z",
  transmission: { total: 13, succeeded: 12, failed: 1 },
};
const time = "2026-12-05 00:00:17";
const detail = '<table><tr><th>자료 전송일시</th><td>' + time + '</td></tr>' +
  '<tr><th>전체자료</th><td>13건</td><th>전송완료</th><td>12건</td></tr>' +
  '<tr><th>전송제외(실패)</th><td>1건</td><th>분석상태</th><td>분석 중</td></tr></table>';
const expected = [[
  { label: "자료전송일시", value: time },
  { label: "전체자료", value: "13" },
  { label: "전송완료", value: "12" },
  { label: "전송제외(실패)", value: "1" },
  { label: "분석상태", value: "분석중" },
]];

function html(body: string): Response {
  return new Response(body, { headers: { "content-type": "text/html;charset=UTF-8" } });
}

function read(body: string) {
  return fetchOfficialResult(form, submission, async () => html(body));
}

test("결과 양식만 한 번 POST하고 같은 출처 리디렉션 내에서만 세션을 공유", async () => {
  const calls: Request[] = [];
  const request: typeof fetch = async (url, init) => {
    calls.push(new Request(url, init));
    if (calls.length === 1) {
      const headers = new Headers({ location: "/cs/result" });
      headers.append("set-cookie", "session=temporary; Secure; HttpOnly; Path=/cs");
      headers.append("set-cookie", "unrelated=hidden; Secure; Path=/other");
      return new Response(null, { status: 302, headers });
    }
    return html(detail);
  };
  const withExtra = { ...form, fields: { ...form.fields, extra: "omit" } };
  assert.deepEqual(await fetchOfficialResult(withExtra, submission, request), expected);
  assert.deepEqual(await fetchOfficialResult(form, submission, request), expected);
  assert.equal(calls.length, 3);
  const [post, get, fresh] = calls;
  assert.equal(post.url, form.action);
  assert.equal(post.method, "POST");
  assert.equal(post.redirect, "manual");
  assert.match(post.headers.get("content-type")!, /application\/x-www-form-urlencoded/);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(await post.text())), form.fields);
  assert.equal(get.url, "https://etas.kotsa.or.kr/cs/result");
  assert.equal(get.method, "GET");
  assert.equal(get.body, null);
  assert.equal(get.headers.get("cookie"), "session=temporary");
  assert.equal(fresh.headers.get("cookie"), null);
});

test("공단 주소 위조와 외부 이동, 인증 정보 재전송, 무한 리디렉션을 차단", async () => {
  let calls = 0;
  const redirected = (location: string, status = 302): typeof fetch => async () => {
    calls++;
    return new Response(null, { status, headers: { location } });
  };
  for (const action of [form.action + "?other", form.action.replace("https:", "http:"), "https://example.test"]) {
    assert.deepEqual(await fetchOfficialResult({ ...form, action }, submission, redirected("/")), []);
  }
  assert.equal(calls, 0);
  for (const location of ["//example.test", "http://etas.kotsa.or.kr/", "https://user@etas.kotsa.or.kr/"]) {
    calls = 0;
    assert.deepEqual(await fetchOfficialResult(form, submission, redirected(location)), []);
    assert.equal(calls, 1);
  }
  calls = 0;
  assert.deepEqual(await fetchOfficialResult(form, submission, redirected("/other", 307)), []);
  assert.equal(calls, 1);
  calls = 0;
  assert.deepEqual(await fetchOfficialResult(form, submission, redirected("/loop")), []);
  assert.equal(calls, 4);
});

test("목록의 한국 시각과 전송 건수가 일치하는 단일 행에서 안전한 값만 추출", async () => {
  const row = (when: string, n: number) =>
    "<tr><td>" + when + "</td><td>가상운수</td><td>private.TXT</td><td>" + n +
    "건</td><td>1</td><td><span>처리&nbsp;완료</span><script>secret</script></td>" +
    "<td>test token &amp; only</td><td>&lt;private&gt;</td></tr>";
  const table = (rows: string) =>
    "<table><thead><tr><th>제출 일시</th><th>회사명</th><th>파일명</th><th>전송성공(건)</th>" +
    "<th>전송실패</th><th>처리 결과</th><th>오류내용</th><th>상태</th></tr></thead><tbody>" +
    rows + "</tbody></table>";
  const wanted = row(time, 12);
  const others = row("2026-12-04 23:59:02", 12) + row("2026-12-05 00:00:35", 12) + row(time, 9);
  assert.deepEqual(await read(table(wanted + others)), [[
    { label: "제출일시", value: time }, { label: "전송성공", value: "12" },
    { label: "전송실패", value: "1" }, { label: "처리결과", value: "처리완료" },
  ]]);
  assert.deepEqual(await read(table(others)), []);
  assert.deepEqual(await read(table(wanted + row("2026-12-05 00:00:23", 12))), []);
  assert.deepEqual(await read(table(wanted) + detail), []);
});

test("상세 항목을 인식하고 날짜만 있거나 건수와 전송 시각의 근거가 부족하면 빈 결과 반환", async () => {
  const data = "<dl><div><dt>업로드 일시</dt><dd>2026.12.05 00:00</dd></div>" +
    "<dt>총 건수</dt><dd>13</dd><dt>접수 상태</dt><dd>정상</dd></dl>";
  assert.deepEqual(await read(data), [[
    { label: "업로드일시", value: "2026-12-05 00:00" },
    { label: "총건수", value: "13" }, { label: "접수상태", value: "정상" },
  ]]);
  for (const body of [
    detail.replace(time, "2026-12-05"), detail.replace(time, "2026-11-35 00:00:17"),
    detail.replace("13건", "3건"), detail.replace("1건", "0건"),
    data.replace("<dt>총 건수</dt><dd>13</dd>", ""), data.replace("업로드", "분석"),
    "<input type=password>" + detail, "<script>document.write('" + detail + "')</script>",
    "<div hidden>" + detail + "</div>", "<iframe src='/unknown'></iframe>",
  ]) assert.deepEqual(await read(body), []);
});

test("제목 행과 일반 셀 머리글을 지원하고 실패 건수만 같을 때는 연결하지 않음", async () => {
  const title = "<tr><th colspan=3>제출 자료</th></tr>";
  const table = "<table>" + title +
    "<tr><td>접수일시</td><td>접수 건수</td><td>분석 결과</td></tr>" +
    "<tr><td>" + time + "</td><td>12</td><td>정상 처리</td></tr></table>";
  assert.deepEqual(await read(table), [[
    { label: "접수일시", value: time }, { label: "접수건수", value: "12" },
    { label: "분석결과", value: "정상처리" },
  ]]);
  assert.deepEqual(await read(detail.replace("<table>", "<table>" + title)), expected);
  assert.deepEqual(await read(table.replace("접수 건수", "실패건수").replace(">12<", ">1<")), []);
  const delayed = { ...submission, updatedAt: "2026-12-04T17:03:12.000Z" };
  assert.deepEqual(await fetchOfficialResult(form, delayed, async () => html(detail)), []);
});

test("헤더와 메타 태그의 EUC-KR 인코딩 인식", async () => {
  const label = Buffer.from("c0fcbcdbc0cfbdc3", "hex"); // 전송일시
  const success = Buffer.from("c0fcbcdbbfcfb7e1", "hex"); // 전송완료
  for (const useHeader of [true, false]) {
    const bytes = Buffer.concat([
      Buffer.from((useHeader ? "" : "<meta charset='euc-kr'>") + "<table><tr><th>"),
      label, Buffer.from("</th><td>" + time + "</td></tr><tr><th>"), success,
      Buffer.from("</th><td>12</td></tr></table>"),
    ]);
    const type = useHeader ? "text/html; charset=CP949" : "text/html";
    const rows = await fetchOfficialResult(form, submission, async () =>
      new Response(bytes, { headers: { "content-type": type } }));
    assert.deepEqual(rows, [[
      { label: "전송일시", value: time }, { label: "전송완료", value: "12" },
    ]]);
  }
});

test("연결 실패, 인증 만료, 허용 크기 초과와 HTML 이외 응답은 원문을 반환하지 않음", async () => {
  const oversized = html(detail + " ".repeat(1024 * 1024));
  const announced = html(detail);
  announced.headers.set("content-length", "2000000");
  for (const response of [oversized, announced, new Response(detail, { status: 403 }), new Response(detail)]) {
    assert.deepEqual(await fetchOfficialResult(form, submission, async () => response), []);
  }
  let signal: AbortSignal | null | undefined;
  const result = await fetchOfficialResult(form, submission, async (_url, init) => {
    signal = init?.signal;
    throw new Error("private test context");
  });
  assert.ok(signal);
  assert.deepEqual(result, []);
});
