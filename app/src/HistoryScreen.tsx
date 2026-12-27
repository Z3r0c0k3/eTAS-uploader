import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError, getOfficialResult, getSubmission, listSubmissions } from "./api";
import { amount, countsFor, dateText, deviceLabels, fileText, guidance, officialRows, pending, stateOf, summaryOf } from "./history";
import type { AppSettings, Submission } from "./types";

type Props = {
  settings: AppSettings;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onSessionError: (settings: AppSettings, error: unknown) => void;
  onSettings: () => void;
  onSubmit: () => void;
  onContact: () => void;
};

// Each view owns its request. Switching records, switching users or refreshing cancels older reads.
function useRead<T>(props: Props, read: (signal: AbortSignal) => Promise<T>, active: (data: T) => boolean) {
  const { settings, onSessionError } = props;
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [request, setRequest] = useState(0);
  const refresh = useCallback(() => setRequest(value => value + 1), []);
  useEffect(() => {
    let closed = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    setLoading(true);
    setError("");
    void read(controller.signal).then(next => {
      if (!closed) setData(next);
    }).catch(caught => {
      if (closed) return;
      if (caught instanceof ApiError && (caught.status === 401 || caught.code === "DEVICE_DISABLED"
          || caught.code === "PRIVACY_CONSENT_REQUIRED" || caught.code === "INVALID_SERVER_URL")) {
        onSessionError(settings, caught);
        return;
      }
      setError(caught instanceof ApiError && caught.status === 404
        ? "기록을 찾을 수 없어요. 보관 기간이 지났거나 삭제됐을 수 있어요."
        : "결과를 불러오지 못했어요. 연결을 확인하고 다시 시도해주세요.");
    }).finally(() => {
      clearTimeout(timeout);
      if (!closed) setLoading(false);
    });
    return () => {
      closed = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [request, read, settings, onSessionError]);
  const waiting = !!data && active(data);
  useEffect(() => {
    if (!waiting || loading || error) return;
    const check = () => { if (!document.hidden) refresh(); };
    const interval = setInterval(check, 20_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", check);
    };
  }, [waiting, loading, error, refresh]);
  return { data, error, loading, refresh };
}

function Reload({ loading, refresh }: { loading: boolean; refresh: () => void }) {
  return <button className="text-button refresh" disabled={loading} onClick={refresh}>
    <span aria-hidden="true">↻</span>{loading ? "조회 중" : "새로고침"}
  </button>;
}

function RequestStatus({ error, loading, refresh, data }: {
  error: string; loading: boolean; refresh: () => void; data?: unknown;
}) {
  if (error) return (
    <div className="history-error" role="alert">
      <p>{error} {data ? "아래는 마지막으로 조회한 결과예요." : ""}</p>
      <button className="text-button" onClick={refresh}>다시 시도</button>
    </div>
  );
  return loading && !data ? <p className="history-loading" role="status">내역을 불러오고 있어요…</p> : null;
}

function Badge({ item }: { item: Submission }) {
  const status = stateOf(item);
  return <span className={"history-badge " + status.tone}>{status.label}</span>;
}

function modeOf(item: Submission) {
  return item.mode === "TRANSMIT" ? "공단 전송" : "검사 전용";
}

function SummaryCard({ item, open }: { item: Submission; open: () => void }) {
  return (
    <li>
      <button className="history-item" onClick={open}>
        <span className="history-line">
          <time>{dateText(item.createdAt)}</time>
          <Badge item={item} />
        </span>
        <strong className="history-title">{fileText(item)}</strong>
        <span className="history-caption">{deviceLabels[item.deviceType]} · {modeOf(item)} · 파일 {amount(item.fileCount, "개")}</span>
        <span className="history-summary">{summaryOf(item)}<span aria-hidden="true">›</span></span>
      </button>
    </li>
  );
}

function HistoryList(props: Props) {
  const { settings, onSelect, onSubmit } = props;
  const request = useRead(props, useCallback((signal: AbortSignal) =>
    listSubmissions(settings, signal), [settings]), items => items.some(pending));
  const items = request.data;
  return (
    <>
      <div className="history-line">
        <span className="history-caption">{items ? "최근 업로드 " + amount(items.length) : "최근 업로드"}</span>
        <Reload {...request} />
      </div>
      <RequestStatus {...request} />
      {items?.length === 0 && !request.error && (
        <div className="empty-state">
          <div className="empty-icon" aria-hidden="true">↑</div>
          <h2>아직 업로드한 기록이 없어요</h2>
          <p>USB를 연결하거나 파일을 선택하면 이곳에서 검사와 공단 전송 결과를 확인할 수 있어요.</p>
          <button className="primary-button compact" onClick={onSubmit}>운행기록 보내기</button>
        </div>
      )}
      {!!items?.length && <ol className="history-list">
        {items.map(item => <SummaryCard key={item.id} item={item} open={() => onSelect(item.id)} />)}
      </ol>}
    </>
  );
}

function CountPanel({ title, values, labels }: {
  title: string; values: Array<number | undefined>; labels: string[];
}) {
  return (
    <section className="result-counts">
      <h3>{title}</h3>
      <dl>{values.map((value, index) => (
        <div key={labels[index]} className={index === 2 && value ? "has-failures" : ""}>
          <dt>{labels[index]}</dt><dd>{amount(value)}</dd>
        </div>
      ))}</dl>
    </section>
  );
}

function OfficialPanel(props: Props & { id: string }) {
  const { id, settings } = props;
  const request = useRead(props, useCallback((signal: AbortSignal) =>
    getOfficialResult(settings, id, signal), [settings, id]), result => result.status === "pending");
  const { data } = request;
  const rows = useMemo(() => data ? officialRows(data) : [], [data]);
  const [visible, setVisible] = useState(5);
  return (
    <section className="setting-card official-results" aria-labelledby="official-title">
      <div className="history-line">
        <h2 id="official-title">공단 eTAS 결과</h2>
        <Reload {...request} />
      </div>
      <RequestStatus {...request} />
      {data && !rows.length && <p className="history-caption" role="status">
        {data.status === "expired" ? "공단 결과의 조회 기간이 지났어요. eTAS에서 직접 확인해주세요."
          : data.status === "pending" ? "공단에서 세부 결과를 준비하고 있어요. 잠시 후 자동으로 다시 확인해요."
          : "공단에서 제공하는 세부 결과를 확인할 수 없어요. eTAS에서 직접 확인해주세요."}
      </p>}
      {!!rows.length && (
        <>
          <p className="history-caption">{amount(rows.length)}{data?.fetchedAt ? " · " + dateText(data.fetchedAt) + " 조회" : ""}</p>
          <ol className="official-cards">
            {rows.slice(0, visible).map((row, index) => (
              <li key={index}>
                <h3>공단 기록 {index + 1}</h3>
                <dl>{row.map(({ label, value }, field) => <div key={field}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
              </li>
            ))}
          </ol>
          {rows.length > visible && <button className="secondary-button" onClick={() => setVisible(value => value + 5)}>
            결과 더 보기 ({visible} / {rows.length})
          </button>}
        </>
      )}
    </section>
  );
}

function HistoryDetail(props: Props & { id: string }) {
  const { settings, id, onSelect, onContact, onSettings } = props;
  const request = useRead(props, useCallback((signal: AbortSignal) =>
    getSubmission(settings, id, signal), [settings, id]), pending);
  const item = request.data;
  const counts = item && countsFor(item);
  const failure = item?.state === "FAILED" || item?.state === "STALLED";
  const settingsAction = item?.state === "READY_TO_TRANSMIT" || item?.errorCode === "ETAS_LOGIN_FAILED"
    || item?.errorCode === "ETAS_ACCOUNT_MISMATCH";
  return (
    <>
      <div className="history-line">
        <button className="text-button" onClick={() => onSelect(null)}>‹ 내역 목록</button>
        <Reload {...request} />
      </div>
      <RequestStatus {...request} />
      {item && counts && (
        <>
          <section className="setting-card result-details">
            <div className="history-line"><Badge item={item} /><span className="history-caption">{modeOf(item)}</span></div>
            <h2>{fileText(item)}</h2>
            <p className="history-caption">{dateText(item.createdAt)} 업로드</p>
            <p className={"result-guidance " + stateOf(item).tone}>{guidance(item)}</p>
            {counts.validation && <CountPanel title="검사 결과" values={counts.validation} labels={["전체", "전송 가능", "전송 불가"]} />}
            {counts.transmission && <CountPanel title="공단 전송 결과" values={counts.transmission} labels={["시도", "성공", "실패"]} />}
            {(counts.partial || (item.state === "SUCCESS" && !counts.transmission)) &&
              <p className="warning-copy">일부 건수가 없거나 합계가 맞지 않아요. 확인된 값만 표시합니다.</p>}
            {settingsAction && <button className="secondary-button" onClick={onSettings}>설정 확인하기</button>}
            {(failure || !!counts.failed || !!counts.rejected) &&
              <button className="secondary-button" onClick={onContact}>처리 결과 문의하기</button>}
          </section>
          {item.state === "SUCCESS" && item.mode === "TRANSMIT" && <OfficialPanel {...props} />}
          <section className="setting-card history-info">
            <h2>접수 정보</h2>
            <dl>
              <div><dt>공단 계정</dt><dd>{item.accountAlias || "미확인"}</dd></div>
              <div><dt>장치</dt><dd>{deviceLabels[item.deviceType] || "미확인"}</dd></div>
              <div><dt>원본 파일</dt><dd>{amount(item.fileCount, "개")}</dd></div>
              <div><dt>상태 변경</dt><dd>{dateText(item.updatedAt)}</dd></div>
              <div><dt>접수 번호</dt><dd>{item.id}</dd></div>
            </dl>
          </section>
        </>
      )}
    </>
  );
}

export function HistoryScreen(props: Props) {
  return (
    <section className="screen history-screen">
      {props.selectedId ? <HistoryDetail key={props.selectedId} {...props} id={props.selectedId} /> : <HistoryList {...props} />}
    </section>
  );
}
