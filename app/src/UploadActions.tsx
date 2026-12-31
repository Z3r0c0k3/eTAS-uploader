import { useState } from "react";
import { formatBytes } from "./files";
import { ItrFolderPicker, type NativeBackup } from "./native-itr-folder";
import type { UploadFailure } from "./upload";

export type UsbChoice = "keep" | "once" | "always";
export interface UsbQuestion {
  receipt: string;
  count: number;
  choose: (choice: UsbChoice) => void;
}

export function UsbPrompt({ question }: { question: UsbQuestion }) {
  const [always, setAlways] = useState(false);
  return (
    <section className="screen">
      <div className="setting-card upload-action" role="dialog" aria-labelledby="usb-question">
        <p className="receipt">{question.receipt}</p>
        <h2 id="usb-question">USB를 초기화하고 안전하게 제거할까요?</h2>
        <p>이번에 접수한 운행기록 {question.count}개만 USB에서 삭제합니다. 다른 파일과 폴더는 그대로 둡니다.</p>
        <p>공단 처리 결과를 기다리지 않고 삭제합니다. 백업 ZIP은 다음 달 이후 새 백업을 만들거나 로그아웃하기 전까지 설정에서 꺼낼 수 있습니다.</p>
        <label className="consent-row">
          <input type="checkbox" checked={always} onChange={event => setAlways(event.target.checked)} />
          <span>항상 초기화 및 안전 제거하기<br /><small>검사 전용일 때도 적용되며 설정에서 끌 수 있습니다.</small></span>
        </label>
        <button className="danger-button" onClick={() => question.choose(always ? "always" : "once")}>기록 삭제 후 안전 제거</button>
        <button className="secondary-button" onClick={() => question.choose("keep")}>USB 그대로 두기</button>
      </div>
    </section>
  );
}

export function ErrorReportAction({ failure, onSend, onCancel }: {
  failure: UploadFailure;
  onSend: () => void;
  onCancel: () => void;
}) {
  return (
    <details className="setting-card report-action">
      <summary>개발자에게 오류 보내기</summary>
      <div className="upload-action">
        <p>이번에 선택한 전체 운행기록 ZIP({formatBytes(failure.backup.size)})과 오류 코드({failure.info.errorCode}), HTTP 상태, 발생 시각, 장치 종류, 제출 방식, 앱 버전을 개발자의 텔레그램 채널로 보냅니다. 이미 접수됐거나 아직 보내지 않은 원본도 포함됩니다.</p>
        <p className="warning-copy">원본에는 차량·운전자 정보와 과거 위치가 포함될 수 있습니다. 텔레그램에서 국외 처리될 수 있으며 기기의 백업을 지워도 채널에 보낸 사본은 남습니다.</p>
        <p>오류 분석을 위한 선택 사항입니다. 보내지 않아도 다시 제출할 수 있습니다.</p>
        <button className="primary-button" onClick={onSend}>동의하고 백업과 오류 보내기</button>
        <button className="secondary-button" onClick={onCancel}>보내지 않기</button>
      </div>
    </details>
  );
}

export function BackupExport({ onExport, onError }: {
  onExport: (backupId: string) => void;
  onError: (error: unknown) => void;
}) {
  const [items, setItems] = useState<NativeBackup[]>();
  const [selected, setSelected] = useState("");
  async function showBackups() {
    try {
      const { items } = await ItrFolderPicker.listBackups();
      setItems(items);
      setSelected(items[0]?.backupId ?? "");
    } catch (error) {
      onError(error);
    }
  }

  return (
    <div className="backup-export">
      {!items ? <button className="text-button" onClick={() => void showBackups()}>기기 백업 목록 보기</button>
        : !items.length ? <p className="privacy-copy" role="status">아직 저장된 백업이 없습니다.</p>
        : <>
          <select aria-label="백업 일시 및 크기" value={selected} onChange={event => setSelected(event.target.value)}>
            {items.map(item => <option key={item.backupId} value={item.backupId}>
              {new Date(item.savedAt).toLocaleString("ko-KR")} · {formatBytes(item.size)}
            </option>)}
          </select>
          <p className="privacy-copy">운행 위치가 담긴 ZIP입니다. 따로 저장한 사본은 자동 삭제되지 않습니다.</p>
          <button className="secondary-button" onClick={() => onExport(selected)}>백업 ZIP 사본 저장</button>
        </>}
    </div>
  );
}
