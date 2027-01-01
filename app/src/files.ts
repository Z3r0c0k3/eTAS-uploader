import type { Account, FileCandidate } from "./types";
import type { NativeItrFolderSelection } from "./native-itr-folder";

const MIN_DTR_BYTES = 69;
const MAX_DTR_BYTES = 512 * 1024 * 1024;

// A GNC export can also contain spreadsheets and unrelated text files.
export function gncRecordExtension(name: string): ".d20" | ".txt" | null {
  if (name.toLowerCase().endsWith(".d20")) return ".d20";
  return /^\d{8}-[가-힣A-Za-z0-9]+-S-\d{2}-\d{7}\.txt$/i.test(name.normalize("NFC")) ? ".txt" : null;
}

export function candidatesFrom(
  files: FileList | File[],
  deviceType: Account["deviceType"] = "ECO_DTG_1000",
): FileCandidate[] {
  const selected = Array.from(files).filter(
    (file) => !(file.webkitRelativePath || file.name).split("/").some(part => part.startsWith("."))
      && (deviceType !== "ITR_100L" || file.name.toLowerCase().endsWith(".txt"))
      && (deviceType !== "GNC_2000" || gncRecordExtension(file.name) !== null),
  );
  return selected.map((file, index) => {
    const relativePath = (file.webkitRelativePath || file.name).normalize("NFC");
    const error = validateRecord(file, deviceType);
    return {
      key: `${relativePath}:${file.size}:${file.lastModified}:${index}`,
      file,
      name: file.name,
      size: file.size,
      lastModified: file.lastModified,
      relativePath,
      valid: !error,
      message: error ?? "제출할 수 있어요",
    };
  });
}

export function candidatesFromNativeItr(
  selection: NativeItrFolderSelection,
  deviceType: Account["deviceType"] = "ITR_100L",
): FileCandidate[] {
  if (!selection.sessionId || !selection.files) return [];
  return selection.files.map((file) => {
    const error = validateRecord(file, deviceType);
    return {
      key: `${selection.sessionId}:${file.fileId}`,
      name: file.name,
      size: file.size,
      lastModified: file.lastModified,
      relativePath: file.relativePath.normalize("NFC"),
      native: { sessionId: selection.sessionId!, fileId: file.fileId, uri: file.uri, sha256: file.sha256 },
      valid: !error,
      message: error ?? "제출할 수 있어요",
    };
  });
}

function validateRecord(file: Pick<File, "name" | "size">, type: Account["deviceType"]): string | null {
  if (type === "ITR_100L") return validateItrTxt(file);
  if (type === "ECO_DTG_1000") return validateDtr(file);
  if (!gncRecordExtension(file.name)) return "GNC-2000 공단 TXT 또는 D20 파일을 선택해주세요";
  if (file.size <= 0) return "기록이 비어 있어요";
  if (file.size > MAX_DTR_BYTES) return "파일 크기가 512MiB를 넘어요. 선택한 원본 파일을 확인해주세요.";
  return null;
}

export function validateItrTxt(file: Pick<File, "name" | "size">): string | null {
  if (!file.name.toLowerCase().endsWith(".txt")) return "ITR TXT 운행기록 파일이 아니에요";
  if (file.size <= 0) return "기록이 비어 있어요";
  if (file.size > MAX_DTR_BYTES) return "파일 크기가 512MiB를 넘어요. 선택한 원본 파일을 확인해주세요.";
  return null;
}

export function takeSelectedFiles(input: {
  files: FileList | File[] | null;
  value: string;
}): File[] {
  const files = input.files ? Array.from(input.files) : [];
  input.value = "";
  return files;
}

export function validateDtr(file: Pick<File, "name" | "size">): string | null {
  if (!file.name.toLowerCase().endsWith(".dtr")) return "DTR 운행기록 파일이 아니에요";
  if (file.size < MIN_DTR_BYTES) return "기록이 비어 있거나 너무 작아요";
  if (file.size > MAX_DTR_BYTES) return "파일 크기가 512MiB를 넘어요. 선택한 원본 파일을 확인해주세요.";
  return null;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
