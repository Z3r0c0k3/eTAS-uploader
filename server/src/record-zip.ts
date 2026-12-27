import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { crc32 } from "node:zlib";
import { openPromise } from "yauzl";

import { AppError } from "./app-error.js";
import { createRecordArchive, type ArchiveFile } from "./itr-archive.js";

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
  extension: ".txt" | ".d20",
  maxFiles: number,
  maxBytes: number,
): Promise<number> {
  const workDir = path.join(path.dirname(source), "extract");
  await mkdir(workDir, { mode: 0o700 });
  try {
    const files = await extractRecords(source, workDir, extension, maxFiles, maxBytes);
    // Stable order keeps retries identical even when ZIP timestamps or traversal order differ.
    files.sort((a, b) => a.fileName < b.fileName ? -1 : a.fileName > b.fileName ? 1 : 0);
    await createRecordArchive(destination, files, extension);
    return files.length;
  } finally {
    await rm(workDir, { recursive: true, force: true });
    await rm(source, { force: true });
  }
}

async function extractRecords(
  source: string,
  workDir: string,
  extension: ".txt" | ".d20",
  maxFiles: number,
  maxBytes: number,
): Promise<ArchiveFile[]> {
  const files: ArchiveFile[] = [];
  const kindLabel = extension === ".d20" ? "GNC" : "ITR";
  const fileLabel = extension === ".d20" ? "D20" : "TXT";
  const seen = new Set<string>();
  let total = 0;
  try {
    const zip = await openPromise(source, { strictFileNames: true, validateEntrySizes: true });
    try {
      if (zip.entryCount > maxFiles) {
        throw new AppError(413, `TOO_MANY_${kindLabel}_FILES`, `${fileLabel} 파일은 최대 ${maxFiles}개까지 제출할 수 있습니다`);
      }
      for await (const entry of zip.eachEntry()) {
        const fileName = entry.fileName.normalize("NFC");
        const kind = (entry.externalFileAttributes >>> 16) & 0o170000;
        if (!isSafeUploadName(fileName) || path.extname(fileName).toLowerCase() !== extension
          || (kind && kind !== 0o100000) || (entry.externalFileAttributes & 0x10)
          || entry.isEncrypted() || ![0, 8].includes(entry.compressionMethod)) {
          throw new AppError(400, `INVALID_${kindLabel}_ENTRY`, `ZIP에는 하위 폴더 없이 일반 ${fileLabel} 파일만 넣어주세요`);
        }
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
        const storedPath = path.join(workDir, String(files.length));
        const digest = createHash("sha256");
        let crc = 0;
        let bytes = 0;
        await pipeline(
          await zip.openReadStreamPromise(entry),
          async function* (chunks) {
            for await (const chunk of chunks) {
              bytes += chunk.length;
              if (bytes > size) throw new Error("ZIP entry size exceeded");
              digest.update(chunk);
              crc = crc32(chunk, crc);
              yield chunk;
            }
          },
          createWriteStream(storedPath, { flags: "wx", mode: 0o600 }),
        );
        if (bytes !== size || crc !== entry.crc32) throw new Error("Invalid ZIP entry checksum");
        files.push({ fileName, storedPath, size, sha256: digest.digest("hex") });
      }
      if (!files.length) throw new AppError(400, `${fileLabel}_REQUIRED`, `${fileLabel} 파일이 한 개 이상 필요합니다`);
      return files;
    } finally {
      zip.close();
    }
  } catch (error) {
    if (error instanceof AppError || (error instanceof Error && "syscall" in error)) throw error;
    throw new AppError(400, `INVALID_${kindLabel}_ZIP`, `손상되었거나 지원되지 않는 ${kindLabel} ZIP 파일입니다`);
  }
}
