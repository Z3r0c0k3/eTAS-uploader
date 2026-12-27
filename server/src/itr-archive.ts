import { createReadStream, createWriteStream } from "node:fs";
import { createGzip } from "node:zlib";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export interface ArchiveFile {
  fileName: string;
  storedPath: string;
  size: number;
  sha256: string;
}

interface ManifestFile {
  archiveName: string;
  fileName: string;
  size: number;
  sha256: string;
}

const TAR_BLOCK_BYTES = 512;

export async function createRecordArchive(
  destination: string,
  files: ArchiveFile[],
  extension: ".txt" | ".d20" = ".txt",
): Promise<void> {
  if (files.length === 0) throw new Error("압축에 포함할 운행기록 파일이 없습니다");
  const manifestFiles: ManifestFile[] = files.map((file, index) => ({
    archiveName: `files/${String(index + 1).padStart(6, "0")}${extension}`,
    fileName: file.fileName.normalize("NFC"),
    size: file.size,
    sha256: file.sha256.toLowerCase(),
  }));
  const manifest = Buffer.from(
    JSON.stringify({ version: 1, fileCount: manifestFiles.length, files: manifestFiles }),
    "utf8",
  );

  async function* tarContents(): AsyncGenerator<Buffer> {
    yield tarHeader("manifest.json", manifest.length);
    yield manifest;
    yield padding(manifest.length);
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index]!;
      const item = manifestFiles[index]!;
      yield tarHeader(item.archiveName, file.size);
      for await (const chunk of createReadStream(file.storedPath)) {
        yield Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      }
      yield padding(file.size);
    }
    yield Buffer.alloc(TAR_BLOCK_BYTES * 2);
  }

  await pipeline(
    Readable.from(tarContents()),
    createGzip({ level: 6 }),
    createWriteStream(destination, { flags: "wx", mode: 0o600 }),
  );
}

function tarHeader(name: string, size: number): Buffer {
  if (!/^[\x20-\x7e]{1,100}$/.test(name)) throw new Error(`안전하지 않은 TAR 경로: ${name}`);
  if (!Number.isSafeInteger(size) || size < 0) throw new Error(`잘못된 TAR 파일 크기: ${size}`);
  const header = Buffer.alloc(TAR_BLOCK_BYTES);
  header.write(name, 0, 100, "ascii");
  writeOctal(header, 100, 8, 0o600);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, 0);
  header.fill(0x20, 148, 156);
  header[156] = "0".charCodeAt(0);
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  header.write("etas", 265, 4, "ascii");
  header.write("etas", 297, 4, "ascii");
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  const encoded = checksum.toString(8).padStart(6, "0");
  header.write(encoded, 148, 6, "ascii");
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

function writeOctal(buffer: Buffer, offset: number, length: number, value: number): void {
  const encoded = value.toString(8).padStart(length - 1, "0");
  if (encoded.length >= length) throw new Error(`TAR 숫자 필드가 너무 큽니다: ${value}`);
  buffer.write(encoded, offset, length - 1, "ascii");
  buffer[offset + length - 1] = 0;
}

function padding(size: number): Buffer {
  const remainder = size % TAR_BLOCK_BYTES;
  return Buffer.alloc(remainder === 0 ? 0 : TAR_BLOCK_BYTES - remainder);
}
