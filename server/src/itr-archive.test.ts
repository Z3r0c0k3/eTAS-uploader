import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createRecordArchive } from "./itr-archive.js";

test("ITR TXT를 매니페스트가 포함된 안전한 tar.gz로 생성", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "etas-itr-archive-"));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const source = path.join(root, "source.txt");
  const destination = path.join(root, "batch.tar.gz");
  await writeFile(source, "trip-data");

  await createRecordArchive(destination, [
    {
      fileName: "20260601-가상00가0000-X-01-0000000.TXT",
      storedPath: source,
      size: 9,
      sha256: "0".repeat(64),
    },
  ]);

  const entries = readTar(gunzipSync(await readFile(destination)));
  assert.deepEqual([...entries.keys()], ["manifest.json", "files/000001.txt"]);
  assert.equal(entries.get("files/000001.txt")?.toString("utf8"), "trip-data");
  const manifest = JSON.parse(entries.get("manifest.json")!.toString("utf8"));
  assert.equal(manifest.version, 1);
  assert.equal(manifest.fileCount, 1);
  assert.equal(manifest.files[0].fileName, "20260601-가상00가0000-X-01-0000000.TXT");
});

function readTar(tar: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const name = nulTerminated(header.subarray(0, 100));
    const size = Number.parseInt(nulTerminated(header.subarray(124, 136)).trim() || "0", 8);
    const start = offset + 512;
    entries.set(name, tar.subarray(start, start + size));
    offset = start + Math.ceil(size / 512) * 512;
  }
  return entries;
}

function nulTerminated(value: Buffer): string {
  const end = value.indexOf(0);
  return value.subarray(0, end < 0 ? value.length : end).toString("utf8");
}
