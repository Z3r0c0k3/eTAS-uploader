import { checkCancelled } from "./api";
import { isAndroid, ItrFolderPicker, stagedFile } from "./native-itr-folder";

export interface RecordBackup {
  backupId: string;
  size: number;
}

// iOS and browser file pickers cannot reliably reopen the source after the import ends.
// Store the ZIP itself, separate from preferences and the short-lived picker session.
const STORE = "archives";

async function inArchiveStore<T>(
  mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>, signal?: AbortSignal,
) {
  checkCancelled(signal);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("etas-record-backups", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    // The login can expire while opening IndexedDB. Never insert after a logout cleared it.
    checkCancelled(signal);
    const transaction = db.transaction(STORE, mode);
    const cancel = () => {
      try { transaction.abort(); } catch { /* Already committed. */ }
    };
    signal?.addEventListener("abort", cancel);
    try {
      const result = await new Promise<T>((resolve, reject) => {
        transaction.onabort = () => reject(transaction.error);
        const request = action(transaction.objectStore(STORE));
        transaction.oncomplete = () => resolve(request.result);
      });
      checkCancelled(signal);
      return result;
    } catch (error) {
      cancel();
      checkCancelled(signal);
      throw error;
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  } finally {
    db.close();
  }
}

export async function saveWebBackup(zip: Blob, key: string, signal?: AbortSignal): Promise<RecordBackup> {
  const now = new Date();
  const month = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
  const backupId = month + "-" + key;
  try {
    await inArchiveStore("readwrite", store => {
      // One transaction rolls the deletion back too if storage is full.
      const saved = store.put(zip, backupId);
      store.delete(IDBKeyRange.upperBound(month, true));
      return saved;
    }, signal);
    return { backupId, size: zip.size };
  } catch {
    checkCancelled(signal);
    throw new Error("기기에 운행기록을 백업할 수 없어요. 저장 공간과 사이트 데이터 허용 여부를 확인해주세요.");
  }
}

export async function openBackup({ backupId, size }: RecordBackup, signal?: AbortSignal): Promise<Blob> {
  checkCancelled(signal);
  if (isAndroid) {
    const stored = await ItrFolderPicker.openBackup({ backupId });
    checkCancelled(signal);
    if (stored.size === size) return stagedFile(stored.uri, "records.zip", size, signal);
  } else {
    const stored = await inArchiveStore("readonly", store => store.get(backupId), signal);
    if (stored instanceof Blob && stored.size === size) return stored;
  }
  throw new Error("이번 전송의 백업 파일을 확인할 수 없습니다.");
}

export async function clearBackups(): Promise<void> {
  if (isAndroid) await ItrFolderPicker.clearBackups();
  else await inArchiveStore("readwrite", store => store.clear());
}
