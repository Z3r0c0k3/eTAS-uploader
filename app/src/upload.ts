import { Zip, ZipDeflate } from "fflate";
import { ApiError, submitRecords } from "./api";
import { isAndroid, ItrFolderPicker, materializeCandidate, stagedFile } from "./native-itr-folder";
import type { Account, AppSettings, FileCandidate, Receipt } from "./types";

async function digest(bytes: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}

function checkCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("Upload cancelled", "AbortError");
}

async function retry<T>(action: () => Promise<T>, signal?: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    checkCancelled(signal);
    try {
      return await action();
    } catch (error) {
      checkCancelled(signal);
      if (attempt >= 2 || !(error instanceof ApiError) || (error.status > 0 && error.status < 500)) throw error;
      await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
    }
  }
}

// The digest is independent of USB traversal order, compression library, timestamps and subdirectories.
export async function packageRecords(files: FileCandidate[], deviceType: "ITR_100L" | "GNC_2000", signal?: AbortSignal) {
  const suffix = deviceType === "ITR_100L" ? ".txt" : ".d20";
  const archiveName = deviceType === "ITR_100L" ? "DATA.zip" : "GNC.zip";
  if (!files.length || files.length > 2000 || files.reduce((sum, file) => sum + file.size, 0) > 512 * 1024 ** 2) {
    throw new Error("운행기록은 1~2,000개, 총 512MB까지 보낼 수 있습니다.");
  }
  const sessionId = files[0].native?.sessionId;
  const native = isAndroid && sessionId && files.every(f => f.native?.sessionId === sessionId && f.native.sha256);
  const parts: BlobPart[] = [];
  const zip = native ? null : new Zip((error, chunk) => {
    if (error) throw error;
    parts.push(new Uint8Array(chunk));
  });
  const unique = new Map<string, string>();
  const ids: string[] = [];
  const ordered = [...files].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  for (const item of ordered) {
    checkCancelled(signal);
    const name = item.name.normalize("NFC");
    if (!item.valid || !name.toLowerCase().endsWith(suffix) || name.startsWith(".")
        || /[<>:"/\\|?*\x00-\x1f]/.test(name)) {
      throw new Error("운행기록 파일명과 크기를 확인해주세요.");
    }
    const bytes = native ? undefined : await (await materializeCandidate(item)).arrayBuffer();
    const hash = bytes ? await digest(bytes) : item.native!.sha256!;
    const key = name.toLowerCase();
    if (unique.has(key)) {
      if (unique.get(key) !== hash) throw new Error("같은 이름의 파일 내용이 서로 달라요. 원본 폴더를 확인해주세요.");
      continue;
    }
    unique.set(key, hash);
    if (zip && bytes) {
      const entry = new ZipDeflate(name, { level: 5 });
      entry.mtime = new Date(2000, 0, 1);
      zip.add(entry);
      entry.push(new Uint8Array(bytes), true);
    } else {
      ids.push(item.native!.fileId);
    }
  }
  const identity = JSON.stringify([...unique].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  const key = await digest(new TextEncoder().encode(identity).buffer);
  if (native) {
    checkCancelled(signal);
    const packed = await ItrFolderPicker.createZip({ sessionId: sessionId!, fileIds: ids, deviceType });
    checkCancelled(signal);
    if (packed.fileCount !== unique.size) throw new Error("압축한 파일 개수가 일치하지 않습니다.");
    return { file: await stagedFile(packed.uri, archiveName, packed.size), key };
  }
  zip!.end();
  return { file: new File(parts, archiveName, { type: "application/zip" }), key };
}

export async function uploadRecords(
  settings: AppSettings,
  account: Account,
  records: FileCandidate[],
  report: (message: string) => void,
  onReceipt?: (receipt: Receipt) => void,
  signal?: AbortSignal,
) {
  if (!records.length) throw new Error("운행기록을 찾지 못했어요. USB 폴더와 장치 설정을 확인해주세요.");
  const invalid = records.find(record => !record.valid);
  if (invalid) throw new Error(invalid.name + " · " + invalid.message);
  const { deviceType } = account;
  const archive = deviceType === "ITR_100L" || (deviceType === "GNC_2000" && records.length > 1);
  const route = !archive ? "submissions" : deviceType === "ITR_100L" ? "itr-archives" : "gnc-archives";
  const send = async (file: File, key: string) => {
    const receipt = await retry(() => submitRecords(
      settings.serverUrl, settings.token, account.id, settings.transmitEnabled ? "TRANSMIT" : "VALIDATE_ONLY",
      file, key, route, account.updatedAt, signal,
    ), signal);
    checkCancelled(signal);
    // Each accepted file has its own result, even when a later file fails.
    onReceipt?.(receipt);
    if (receipt.state === "FAILED" || receipt.state === "STALLED") {
      throw new Error("이전에 접수한 기록 처리에 문제가 있어요. 중복 전송을 막기 위해 다시 보내기 전에 업로드 내역에서 처리 상태를 확인해주세요.");
    }
  };
  if (archive) {
    report("운행기록 " + records.length + "개를 모아 압축하고 있어요");
    const { file, key } = await packageRecords(records, deviceType, signal);
    checkCancelled(signal);
    report("압축 파일을 보내고 있어요");
    await send(file, key);
    return;
  }
  for (const [index, record] of records.entries()) {
    checkCancelled(signal);
    report("운행기록을 보내고 있어요 (" + (index + 1) + "/" + records.length + ")");
    const file = await materializeCandidate(record);
    const hash = record.native?.sha256 ?? await digest(await file.arrayBuffer());
    // A single D20's basename can affect how the converter handles it (e.g. MASTER).
    const key = deviceType === "GNC_2000"
      ? await digest(new TextEncoder().encode(JSON.stringify([file.name.normalize("NFC").toLowerCase(), hash])).buffer)
      : hash;
    await send(file, key);
  }
}
