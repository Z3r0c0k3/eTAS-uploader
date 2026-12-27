import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";
import { CookieJar } from "tough-cookie";

import type { SubmissionRecord } from "./domain.js";
import { parseResultFormJson, type ResultFormPayload } from "./result-link.js";

type Submission = Pick<SubmissionRecord, "createdAt" | "updatedAt" | "transmission">;
type Field = { label: string; value: string };

const MAX_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 3;
const MATCH_WINDOW_MS = 3 * 60_000;

export async function fetchOfficialResult(
  payload: ResultFormPayload,
  submission: Submission,
  request: typeof fetch = fetch,
): Promise<Field[][]> {
  try {
    // Revalidate the fixed HTTPS endpoint and copy only the five expected POST fields.
    const form = parseResultFormJson(JSON.stringify(payload));
    const html = await fetchPage(form, request);
    if (!html) return [];
    const document = parse(html);
    const matches: Field[][] = [];
    for (const element of descendants(document)) {
      if (element.tagName === "input" && attribute(element, "type")?.toLowerCase() === "password") return [];
      if (element.tagName !== "table" && element.tagName !== "dl") continue;
      for (const row of resultRows(element)) {
        const fields = matchUpload(row, submission);
        if (!fields) continue;
        // The link authenticates the enterprise, not a specific upload. Never guess between matches.
        if (matches.length) return [];
        matches.push(fields);
      }
    }
    return matches;
  } catch {
    // Network errors may include session URLs. Keep such details out of logs and API responses.
    return [];
  }
}

async function fetchPage(form: ResultFormPayload, request: typeof fetch): Promise<string | undefined> {
  const cookies = new CookieJar();
  const signal = AbortSignal.timeout(7_000);
  let url = new URL(form.action);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const headers = new Headers({ Accept: "text/html, application/xhtml+xml" });
    const cookie = cookies.getCookieStringSync(url.href);
    if (cookie) headers.set("Cookie", cookie);
    const response = await request(url.href, {
      method: hop === 0 ? "POST" : "GET",
      body: hop === 0 ? new URLSearchParams(form.fields) : undefined,
      headers,
      redirect: "manual",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal,
    });
    if (response.status === 200) return readHtml(response);
    await response.body?.cancel();
    const location = response.headers.get("location");
    // Following a 307/308 from the initial POST would replay the credentials at a different path.
    const redirects = hop === 0 ? [301, 302, 303] : [301, 302, 303, 307, 308];
    if (!location || !redirects.includes(response.status)) return;
    const next = new URL(location, url);
    if (next.protocol !== "https:" || next.origin !== url.origin || next.username || next.password) return;
    for (const value of response.headers.getSetCookie()) {
      cookies.setCookieSync(value, url.href, { ignoreError: true });
    }
    url = next;
  }
}

async function readHtml(response: Response): Promise<string | undefined> {
  const type = response.headers.get("content-type") ?? "";
  if (!response.body) return;
  if (!/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(type)
    || Number(response.headers.get("content-length")) > MAX_BYTES) {
    await response.body.cancel();
    return;
  }
  const data = Buffer.alloc(MAX_BYTES);
  let size = 0;
  // Count decompressed bytes even on chunked responses with no Content-Length.
  for await (const chunk of response.body) {
    if (chunk.length > MAX_BYTES - size) return;
    data.set(chunk, size);
    size += chunk.length;
  }
  const bytes = data.subarray(0, size);
  const meta = bytes.toString("latin1", 0, 2048).match(/<meta\s[^>]*charset\s*=\s*["']?([\w-]+)/i);
  const charset = type.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] ?? meta?.[1] ?? "utf-8";
  const korean = /^(?:euc-?kr|windows-949|cp949|ks_c_5601-1987)$/i.test(charset);
  if (!korean && !/^utf-?8$/i.test(charset)) return;
  return new TextDecoder(korean ? "euc-kr" : "utf-8", { fatal: true }).decode(bytes);
}

function attribute(element: Html.Element, name: string): string | undefined {
  return element.attrs.find((attr) => attr.name === name)?.value;
}

function visible(element: Html.Element): boolean {
  return !/^(?:script|style|template|noscript|iframe|svg|head)$/.test(element.tagName)
    && attribute(element, "hidden") === undefined
    && attribute(element, "aria-hidden") !== "true"
    && !/(display\s*:\s*none|visibility\s*:\s*hidden)/i.test(attribute(element, "style") ?? "");
}

function* descendants(parent: Html.ParentNode, depth = 0): Generator<Html.Element> {
  if (depth > 64) throw new Error("HTML depth exceeded");
  for (const child of parent.childNodes) {
    if (!("tagName" in child) || !visible(child)) continue;
    yield child;
    yield* descendants(child, depth + 1);
  }
}

function cellText(node: Html.ParentNode, depth = 0): string {
  if (depth > 64) throw new Error("HTML depth exceeded");
  let text = "";
  for (const child of node.childNodes) {
    if ("value" in child) text += child.value;
    else if ("tagName" in child && visible(child) && !/^(table|dl)$/.test(child.tagName)) {
      text += child.tagName === "br" ? " " : cellText(child, depth + 1);
    }
  }
  return text.replace(/\s+/g, " ").trim();
}

function children(parent: Html.Element, tags: string[]): Html.Element[] {
  return parent.childNodes.filter((node): node is Html.Element =>
    "tagName" in node && tags.includes(node.tagName) && visible(node));
}

function pairs(cells: Html.Element[]): Field[] {
  const fields: Field[] = [];
  for (let i = 0; i < cells.length; i += 2) {
    if (!/^(th|dt)$/.test(cells[i].tagName) || !/^(td|dd)$/.test(cells[i + 1]?.tagName)) return [];
    fields.push({ label: cellText(cells[i]), value: cellText(cells[i + 1]) });
  }
  return fields;
}

function* resultRows(element: Html.Element): Generator<Field[]> {
  if (element.tagName === "dl") {
    const cells = children(element, ["dt", "dd", "div"]).flatMap((child) =>
      child.tagName === "div" ? children(child, ["dt", "dd"]) : [child]);
    yield pairs(cells);
    return;
  }

  // Never flatten nested tables, shifted columns or a footer into a submission row.
  let headings: string[] | undefined;
  const detail: Field[] = [];
  for (const section of children(element, ["thead", "tbody"])) {
    for (const tr of children(section, ["tr"])) {
      const cells = children(tr, ["th", "td"]);
      if (!cells.length) continue;
      if (cells.some((cell) => Number(attribute(cell, "rowspan") ?? 1) !== 1)) return;
      const title = cells.length === 1 && Number(attribute(cells[0], "colspan")) > 1;
      if (title) continue;
      const texts = cells.map((cell) => cellText(cell));
      if (cells.every((cell) => cell.tagName === "th") || section.tagName === "thead"
        || (!headings && cells.every((cell) => cell.tagName === "td")
          && texts.some((label) => UPLOAD_TIME.test(label.replace(/\s+/g, ""))))) {
        headings = texts;
      } else if (headings) {
        if (headings.length !== cells.length) continue;
        if (cells.some((cell) => Number(attribute(cell, "colspan") ?? 1) !== 1)) continue;
        const columns = headings;
        yield texts.map((value, index) => ({ label: columns[index], value }));
      } else {
        detail.push(...pairs(cells));
      }
    }
  }
  if (!headings && detail.length) yield detail;
}

// Interpret portal timestamps without an explicit timezone as Korean local time. A date alone cannot identify an upload.
function uploadTime(text: string): { value: string; time: number; precision: number } | undefined {
  const m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (!m) return;
  const [, year, month, day, hour, minute, second] = m;
  const date = [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
  const value = date + " " + hour.padStart(2, "0") + ":" + minute + (second ? ":" + second : "");
  const stamp = value.replace(" ", "T") + (second ? "" : ":00");
  const utc = Date.parse(stamp + "Z");
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 19) !== stamp) return;
  return { value, time: utc - 9 * 60 * 60_000, precision: second ? 1_000 : 60_000 };
}

const UPLOAD_TIME = /^(?:자료)?(?:전송|제출|접수|업로드|등록)(?:일시|일자|시간|일)$/;
const STATUS_LABEL = /^(?:자료)?(?:전송|제출|접수|업로드|처리|분석|검증|진행)?(?:상태|결과|여부)$/;
const STATUS = /^(?:전송|제출|접수|업로드|처리|분석|검증)?(?:대기|중|진행중|처리중|완료|성공|정상|정상처리|실패|오류|부분성공|일부실패|제외|반려|미처리|미완료|접수)$/;
const TOTAL = /^(?:전체|총|전송대상)(?:자료|파일|데이터)?(?:건수|개수|수)?$/;
const SUCCESS = /^(?:전송(?:성공|완료)?|성공|접수|제출|업로드)(?:자료|파일)?(?:건수|개수|수)?$/;
const FAILED = /^(?:전송)?(?:실패|제외|제외\(실패\))(?:자료|파일)?(?:건수|개수|수)?$/;
const PROCESS_COUNT = /^(?:분석|처리|검증|오류|정상|중복)(?:성공|완료|실패|오류)?(?:자료|파일)?(?:건수|개수|수)?$/;

export function processingOfficialResult(rows: Field[][]): boolean {
  return rows.some(row => row.some(({ label, value }) =>
    STATUS_LABEL.test(label) && /(?:대기|중)$/.test(value)));
}

function matchUpload(row: Field[], submission: Submission): Field[] | undefined {
  const end = Date.parse(submission.updatedAt);
  // Exclude unrelated uploads during long waits in the server/agent queue.
  const start = Math.max(Date.parse(submission.createdAt), end - MATCH_WINDOW_MS);
  if (!(start <= end)) return;
  const { total, succeeded, failed } = submission.transmission;
  const fields: Field[] = [];
  let timed = false;
  let positiveMatch = false;
  let outcome = false;
  const seen = new Set<string>();

  for (const field of row) {
    const label = field.label.replace(/\s+/g, "").replace(/(?:[:：]|\(건\))$/, "");
    const text = field.value;
    // Do not relay free text, names, filenames, HTML, identifiers or hidden form inputs.
    if (label.length > 24 || text.length > 48) continue;
    let value: string;
    if (UPLOAD_TIME.test(label)) {
      const stamp = uploadTime(text);
      if (!stamp || timed || stamp.time > end || stamp.time + stamp.precision <= start) return;
      timed = true;
      value = stamp.value;
    } else if (STATUS_LABEL.test(label)) {
      value = text.replace(/\s+/g, "");
      if (!STATUS.test(value)) continue;
      outcome = true;
    } else {
      const count = /^(0|[1-9]\d{0,6}|[1-9]\d{0,2}(?:,\d{3}){1,2})\s*(?:건|개)?$/.exec(text);
      if (!count) continue;
      const n = Number(count[1].replaceAll(",", ""));
      if (n > 9_999_999) continue;
      if (TOTAL.test(label)) {
        if (n !== total) return;
        positiveMatch ||= n > 0;
      } else if (SUCCESS.test(label)) {
        if (n !== succeeded) return;
        positiveMatch ||= n > 0;
        outcome = true;
      } else if (FAILED.test(label)) {
        if (n !== failed) return;
        outcome = true;
      } else if (PROCESS_COUNT.test(label)) {
        outcome = true;
      } else {
        continue;
      }
      value = String(n);
    }
    if (seen.has(label) || fields.length >= 16) return;
    seen.add(label);
    fields.push({ label, value });
  }
  return timed && positiveMatch && outcome ? fields : undefined;
}
