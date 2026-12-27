import type { Account, OfficialResult, Submission } from "./types";

export const deviceLabels: Record<Account["deviceType"], string> = {
  ECO_DTG_1000: "ECO DTG-1000", ITR_100L: "ITR-100L", GNC_2000: "GNC-2000",
};

const inProgress = {
  RECEIVED: "서버 접수", RETRY_WAIT: "재시도 대기", FORWARDING: "처리 서버로 전달 중",
  QUEUED: "처리 대기", CONVERTING: "원본 변환 중", VALIDATING: "운행기록 검사 중", TRANSMITTING: "공단 전송 중",
};

export function pending(item: Submission): boolean {
  return Object.hasOwn(inProgress, item.state);
}

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function amount(value: unknown, unit = "건") {
  const number = count(value);
  return number === undefined ? "미확인" : number.toLocaleString("ko-KR") + unit;
}

export function dateText(value?: string) {
  const date = new Date(value ?? "");
  return Number.isFinite(date.getTime())
    ? date.toLocaleString("ko-KR", {
        year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      })
    : "일시 미확인";
}

export function fileText(item: Submission) {
  if (typeof item.originalFileName !== "string") return "운행기록";
  return item.originalFileName.split(/[/\\]/).at(-1)?.trim() || "운행기록";
}

export function countsFor(item: Submission) {
  const v = item.validation;
  const t = item.mode === "TRANSMIT" ? item.transmission : undefined;
  const validation = [count(v?.total), count(v?.transferable), count(v?.rejected)];
  const transmission = [count(t?.total), count(t?.succeeded), count(t?.failed)];
  // An untouched protobuf summary contains three zeros. It is not evidence of a finished check.
  const present = (values: Array<number | undefined>) => values.some(value => value && value > 0);
  const inconsistent = ([total, yes, no]: Array<number | undefined>) =>
    total === undefined || yes === undefined || no === undefined || total !== yes + no;
  return {
    validation: present(validation) ? validation : null,
    transmission: present(transmission) ? transmission : null,
    partial: (present(validation) && inconsistent(validation)) || (present(transmission) && inconsistent(transmission))
      || (validation[1] !== undefined && transmission[0] !== undefined && present(transmission)
        && present(validation) && transmission[0] !== validation[1]),
    rejected: validation[2] ?? 0,
    failed: transmission[2] ?? 0,
    succeeded: transmission[1] ?? 0,
  };
}

export function stateOf(item: Submission) {
  const c = countsFor(item);
  if (pending(item)) return { label: inProgress[item.state as keyof typeof inProgress], tone: "working" };
  if (item.state === "STALLED") return { label: "처리 중단", tone: "failed" };
  if (item.state === "FAILED") return { label: "처리 실패", tone: "failed" };
  if (item.state === "READY_TO_TRANSMIT") {
    return { label: c.rejected ? "검사 완료 · 전송 불가 포함" : "검사 완료", tone: c.rejected ? "mixed" : "checked" };
  }
  if (item.state === "SUCCESS" && item.mode === "TRANSMIT") {
    if (c.failed || c.rejected) return { label: "전송 성공 · 일부 제외", tone: "mixed" };
    return { label: "전송 성공", tone: "success" };
  }
  return { label: "상태 확인 필요", tone: "mixed" };
}

export function summaryOf(item: Submission) {
  const c = countsFor(item);
  if (item.state === "READY_TO_TRANSMIT") {
    return c.validation ? "전송 가능 " + amount(c.validation[1]) + " · 전송 불가 " + amount(c.validation[2]) : "공단 미전송";
  }
  const pieces: string[] = [];
  if (c.transmission) {
    pieces.push("성공 " + amount(c.transmission[1]), "실패 " + amount(c.transmission[2]));
  }
  if (c.rejected) pieces.push("전송 불가 " + amount(c.rejected));
  if (pieces.length) return pieces.join(" · ");
  if (item.state === "SUCCESS") return "세부 건수 미확인";
  if (item.state === "FAILED" || item.state === "STALLED") return "원인과 다음 조치를 확인하세요.";
  return "처리 상태를 확인하고 있어요.";
}

// The agent's errorMessage and raw_status can include local paths and account details.
export function guidance(item: Submission) {
  if (item.state === "FAILED" || item.state === "STALLED") {
    switch (item.errorCode) {
      case "ETAS_LOGIN_FAILED":
      case "ETAS_ACCOUNT_MISMATCH":
        return "공단 계정을 확인할 수 없어요. 설정에서 공단 아이디와 비밀번호를 다시 입력하고 저장해주세요.";
      case "ETAS_NO_TRANSFERABLE_FILES":
        return "전송 가능한 파일이 없어요. 원본의 운행 기간과 장치 종류가 맞는지 확인해주세요.";
      case "ETAS_VALIDATION_AMBIGUOUS":
        return "공단 검사 건수가 서로 맞지 않아 중단했어요. 원본 파일 수와 검사 결과를 비교해주세요.";
      case "ETAS_TRANSMIT_INSUFFICIENT_SUCCESS":
        return "성공 건수가 처리 기준에 미달했어요. 일부 기록은 이미 전송됐을 수 있으니 공단 내역에서 누락된 기록을 확인해주세요.";
      case "ETAS_TRANSMIT_TIMEOUT":
        return "공단의 응답을 제때 받지 못했어요. 이미 전송됐을 수 있으니 다시 보내기 전에 공단 내역을 확인해주세요.";
      default:
        return "처리를 끝내지 못했어요. 다시 보내기 전에 공단에서 같은 시간대의 전송 내역을 확인해 중복 제출을 피해주세요.";
    }
  }
  if (item.state === "READY_TO_TRANSMIT") {
    return item.mode === "VALIDATE_ONLY"
      ? "검사 전용으로 처리해 공단에 보내지 않았어요. 제출하려면 설정에서 ‘공단 전송 사용’을 켠 뒤 파일을 다시 보내세요."
      : "검사를 마쳤지만 공단에 전송되지 않았어요. 검사 결과와 설정의 ‘공단 전송 사용’을 확인해주세요.";
  }
  if (item.state === "SUCCESS" && item.mode === "TRANSMIT") {
    const c = countsFor(item);
    return c.failed || c.rejected
      ? "검사에서 제외된 기록과 전송에 실패한 기록은 따로 표시해요. 다시 보내기 전에 아래 공단 결과와 원본 기록을 비교해주세요."
      : "공단 전송 처리가 끝났어요. 아래에서 eTAS의 세부 결과를 확인하세요.";
  }
  if (pending(item)) return item.mode === "TRANSMIT"
    ? "처리가 끝나면 이 화면에 전송 결과가 표시돼요."
    : "검사 전용으로 처리하고 있어요. 공단에는 보내지 않아요.";
  return "상태를 다시 조회해주세요.";
}

function plainText(input: unknown): string {
  if (typeof input !== "string" || /[<>]|https?:\/\/|javascript:/i.test(input)) return "";
  return input.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").trim();
}

const countLabel = /^(?:전체|총|전송대상|전송(?:성공|완료)?|성공|접수|제출|업로드|(?:전송)?(?:실패|제외|제외\(실패\))|(?:분석|처리|검증|오류|정상|중복)(?:성공|완료|실패|오류)?)(?:자료|파일|데이터)?(?:건수|개수|수)?$/;
const fieldLabels = new Map([
  ["자료전송일시", "자료 전송 일시"], ["전송일시", "전송 일시"], ["접수일시", "접수 일시"],
  ["전체자료", "전체 자료"], ["총건수", "총 건수"], ["전송완료", "전송 완료"], ["전송성공", "전송 성공"],
  ["전송제외(실패)", "전송 제외(실패)"], ["전송실패", "전송 실패"], ["분석상태", "분석 상태"],
  ["접수상태", "접수 상태"], ["처리결과", "처리 결과"], ["분석결과", "분석 결과"],
]);

function formatField(label: string, value: string) {
  const key = label.replace(/\s/g, "");
  const numeric = /^(?:\d+|\d{1,3}(?:,\d{3})+)\s*건?$/.test(value);
  const number = Number(value.replace(/[,\s건]/g, ""));
  return {
    label: fieldLabels.get(key) ?? label,
    value: numeric && countLabel.test(key) && Number.isSafeInteger(number) ? amount(number) : value,
  };
}

export function officialRows(result: OfficialResult) {
  if (result.status !== "available" || !Array.isArray(result.rows)) return [];
  return result.rows.map(row => {
    if (!Array.isArray(row)) return [];
    return row.flatMap(field => {
      const label = plainText(field?.label);
      const value = plainText(field?.value);
      if (!label || !value || /비밀번호|인증키|토큰|password|token|secret/i.test(label)) return [];
      return [formatField(label, value)];
    });
  }).filter(row => row.length > 0);
}
