import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

import type { Account, FileCandidate } from "./types";

export interface NativeItrFile {
  fileId: string;
  name: string;
  relativePath: string;
  size: number;
  lastModified: number;
  uri?: string;
  sha256?: string;
}

export interface NativeItrFolderSelection {
  cancelled?: boolean;
  sessionId?: string;
  files?: NativeItrFile[];
  usbCleanupAvailable?: boolean;
}

export interface NativeBackup {
  backupId: string;
  size: number;
  savedAt: number;
}

interface ItrFolderPickerPlugin {
  addListener(event: "usbAttached", listener: () => void): Promise<PluginListenerHandle>;
  pendingUsb(): Promise<{ pending: boolean }>;
  consumeUsb(input: { accountId: string; deviceType: Account["deviceType"] }): Promise<NativeItrFolderSelection & { attached: boolean }>;
  resetUsbFolders(): Promise<void>;
  createZip(input: { sessionId: string; fileIds: string[]; deviceType: "ITR_100L" | "GNC_2000" }): Promise<{ uri: string; size: number; fileCount: number; sha256: string }>;
  selectFolder(input: { deviceType: Account["deviceType"] }): Promise<NativeItrFolderSelection>;
  selectFiles(input: { deviceType: Account["deviceType"] }): Promise<NativeItrFolderSelection>;
  backupSession(input: { sessionId: string; fileIds: string[] }): Promise<{ backupId: string; size: number }>;
  openBackup(input: { backupId: string }): Promise<{ uri: string; size: number }>;
  listBackups(): Promise<{ items: NativeBackup[] }>;
  exportBackup(input: { backupId: string }): Promise<{ saved: boolean }>;
  clearBackups(): Promise<void>;
  finishUsb(input: { sessionId: string; fileIds: string[] }): Promise<{ deletedCount: number; ejected: boolean }>;
  openStorageSettings(): Promise<void>;
  readFile(input: { sessionId: string; fileId: string }): Promise<{ data: string }>;
  releaseSession(input: { sessionId: string }): Promise<void>;
}

export const ItrFolderPicker = registerPlugin<ItrFolderPickerPlugin>("ItrFolderPicker");
export const isAndroid = Capacitor.getPlatform() === "android";

export function usesNativeItrFolderPicker(): boolean {
  return ["ios", "android"].includes(Capacitor.getPlatform());
}

export async function selectNativeItrFolder(deviceType: Account["deviceType"] = "ITR_100L"): Promise<NativeItrFolderSelection> {
  return ItrFolderPicker.selectFolder({ deviceType });
}

export async function stagedFile(uri: string, name: string, size: number, signal?: AbortSignal): Promise<File> {
  if (!uri.startsWith("file:///")) throw new Error("USB 임시 파일 경로가 올바르지 않습니다.");
  const response = await fetch(Capacitor.convertFileSrc(uri), { signal });
  if (!response.ok) throw new Error("USB에서 가져온 파일을 열지 못했습니다.");
  const blob = await response.blob();
  if (blob.size !== size) throw new Error("USB에서 가져온 파일 크기가 달라졌습니다.");
  return new File([blob], name, { type: "application/octet-stream" });
}

export async function materializeCandidate(candidate: FileCandidate, signal?: AbortSignal): Promise<File> {
  if (candidate.file) return candidate.file;
  if (!candidate.native) throw new Error("선택한 파일을 읽을 수 없습니다");
  if (candidate.native.uri) return stagedFile(candidate.native.uri, candidate.name, candidate.size, signal);

  const result = await ItrFolderPicker.readFile(candidate.native);
  const binary = window.atob(result.data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  if (bytes.byteLength !== candidate.size) {
    throw new Error(`${candidate.name} 파일 크기가 선택 당시와 달라졌습니다`);
  }
  const contents = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return new File([contents], candidate.name, {
    type: "text/plain",
    lastModified: candidate.lastModified,
  });
}

export async function releaseNativeCandidateSessions(candidates: FileCandidate[]): Promise<void> {
  const sessionIds = new Set(
    candidates.map((candidate) => candidate.native?.sessionId).filter((value): value is string => Boolean(value)),
  );
  await Promise.all(
    [...sessionIds].map((sessionId) =>
      ItrFolderPicker.releaseSession({ sessionId }).catch(() => undefined),
    ),
  );
}
