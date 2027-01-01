import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { crc32 } from "node:zlib";
import { openPromise } from "yauzl";

import { AppError } from "./app-error.js";
import type { DeviceType } from "./domain.js";
import { createRecordArchive, type ArchiveFile } from "./itr-archive.js";

const GNC_TXT_NAME = /^\d{8}-[가-힣A-Za-z0-9]+-S-\d{2}-\d{7}\.txt$/i;
const GNC_TXT_HEADER = Buffer.from("############GNC-2000", "ascii");

/** Files eventually reach Windows. Allow a single regular basename only. */
export function isSafeUploadName(name: string): boolean {
  return Boolean(name) && Buffer.byteLength(name) <= 240
    && !/[\x00-\x1f<>:"/\\|?*\uFFFD]|[ .]$/.test(name)
    && !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(name);
}

/** Stream one flat mobile ZIP into the Windows agent's verified tar.gz format. */
export async function convertRecordZip(
  source: string,
  destination: string,
  deviceType: "ITR_100L" | "GNC_2000",
  maxFiles: number,
  maxBytes: number,
): Promise<{ count: number; extension: ".txt" | ".d20" }> {
  const workDir = path.join(path.dirname(source), "extract");
  await mkdir(workDir, { mode: 0o700 });
  try {
    const { files } = await readRecords(source, workDir, deviceType, maxFiles, maxBytes);
    const extension = files[0].fileName.toLowerCase().endsWith(".d20") ? ".d20" : ".txt";
    // Stable order keeps retries identical even when ZIP timestamps or traversal order differ.
    files.sort((a, b) => a.fileName < b.fileName ? -1 : a.fileName > b.fileName ? 1 : 0);
    await createRecordArchive(destination, files, extension);
    return { count: files.length, extension };
  } finally {
    await rm(workDir, { recursive: true, force: true });
    await rm(source, { force: true });
  }
}

/** Check the backup in place. No expanded copy is stored or submitted to the agent. */
export async function validateReportZip(
  source: string,
  deviceType: DeviceType,
  maxFiles: number,
  maxBytes: number,
): Promise<number> {
  return (await readRecords(source, undefined, deviceType, maxFiles, maxBytes)).count;
}

async function readRecords(
  source: string,
  workDir: string | undefined,
  deviceType: DeviceType,
  maxFiles: number,
  maxBytes: number,
): Promise<{ files: ArchiveFile[]; count: number }> {
  const files: ArchiveFile[] = [];
  const report = workDir === undefined;
  const kindLabel = report ? "REPORT" : deviceType === "GNC_2000" ? "GNC" : "ITR";
  let extension = deviceType === "ECO_DTG_1000" ? ".dtr" : deviceType === "ITR_100L" ? ".txt" : undefined;
  const defaultLabel = extension?.slice(1).toUpperCase() ?? "D20";
  const allowed = extension ? defaultLabel : "D20 또는 GNC 표준 TXT";
  const seen = new Set<string>();
  let total = 0;
  try {
    const zip = await openPromise(source, { strictFileNames: true, validateEntrySizes: true });
    try {
      if (zip.entryCount > maxFiles) {
        throw new AppError(413, `TOO_MANY_${kindLabel}_FILES`, `${allowed} 파일은 최대 ${maxFiles}개까지 제출할 수 있습니다`);
      }
      for await (const entry of zip.eachEntry()) {
        const fileName = entry.fileName.normalize("NFC");
        const kind = (entry.externalFileAttributes >>> 16) & 0o170000;
        // Mobile backups can prefix duplicate basenames with their numeric position.
        const baseName = report ? fileName.replace(/^[1-9]\d{0,3}\//, "") : fileName;
        // GNC exports are either raw D20 or ready-to-submit TXT, never a mixture.
        const entryExtension = path.extname(baseName).toLowerCase();
        extension ??= entryExtension === ".txt" ? ".txt" : ".d20";
        const gncTxt = deviceType === "GNC_2000" && extension === ".txt";
        if (!isSafeUploadName(baseName) || entryExtension !== extension
          || (gncTxt && !GNC_TXT_NAME.test(baseName))
          || (kind && kind !== 0o100000) || (entry.externalFileAttributes & 0x10)
          || entry.isEncrypted() || ![0, 8].includes(entry.compressionMethod)) {
          throw new AppError(400, `INVALID_${kindLabel}_ENTRY`, report
            ? `백업 ZIP에는 일반 ${allowed} 파일만 넣어주세요`
            : `ZIP에는 하위 폴더 없이 일반 ${allowed} 파일만 넣어주세요`);
        }
        if (report) {
          // The original ZIP is forwarded. Reject conflicting names across ZIP readers.
          const local = await zip.readLocalFileHeaderPromise(entry);
          if (!local.fileName.equals(entry.fileNameRaw) || local.fileName.toString("utf8") !== entry.fileName) {
            throw new AppError(400, "INVALID_REPORT_ENTRY", "백업 ZIP 파일명이 일치하지 않습니다");
          }
        }
        const fileLabel = extension.slice(1).toUpperCase();
        const nameKey = fileName.toLocaleLowerCase("ko-KR");
        if (seen.has(nameKey)) {
          throw new AppError(409, `${kindLabel}_FILE_NAME_CONFLICT`, `ZIP에 같은 이름의 ${fileLabel} 파일이 있습니다`);
        }
        seen.add(nameKey);
        const size = entry.uncompressedSize;
        if (!size) throw new AppError(400, `EMPTY_${fileLabel}`, `빈 ${fileLabel} 파일은 제출할 수 없습니다`);
        total += size;
        if (!Number.isSafeInteger(total) || total > maxBytes) {
          throw new AppError(413, `${kindLabel}_BATCH_TOO_LARGE`, `${fileLabel} 전체 크기가 허용 한도를 초과했습니다`);
        }

        // Never use client filenames to construct paths on disk.
        const storedPath = workDir && path.join(workDir, String(files.length));
        const digest = storedPath && createHash("sha256");
        const header = gncTxt ? Buffer.alloc(GNC_TXT_HEADER.length) : undefined;
        let crc = 0;
        let bytes = 0;
        await pipeline(
          await zip.openReadStreamPromise(entry),
          async function* (chunks) {
            for await (const chunk of chunks) {
              if (header && bytes < header.length) chunk.copy(header, bytes);
              bytes += chunk.length;
              if (bytes > size) throw new Error("ZIP entry size exceeded");
              if (digest) digest.update(chunk);
              crc = crc32(chunk, crc);
              yield chunk;
            }
          },
          storedPath
            ? createWriteStream(storedPath, { flags: "wx", mode: 0o600 })
            : new Writable({ write(_chunk, _encoding, done) { done(); } }),
        );
        if (bytes !== size || crc !== entry.crc32) throw new Error("Invalid ZIP entry checksum");
        if (header && !header.equals(GNC_TXT_HEADER)) {
          throw new AppError(400, `INVALID_${kindLabel}_ENTRY`, "GNC-2000 표준 TXT 헤더를 확인해주세요");
        }
        if (storedPath && digest) files.push({ fileName, storedPath, size, sha256: digest.digest("hex") });
      }
      if (!seen.size) throw new AppError(400, `${defaultLabel}_REQUIRED`, `${allowed} 파일이 한 개 이상 필요합니다`);
      return { files, count: seen.size };
    } finally {
      zip.close();
    }
  } catch (error) {
    if (error instanceof AppError || (error instanceof Error && "syscall" in error)) throw error;
    throw new AppError(400, `INVALID_${kindLabel}_ZIP`, `손상되었거나 지원되지 않는 ${kindLabel} ZIP 파일입니다`);
  }
}
