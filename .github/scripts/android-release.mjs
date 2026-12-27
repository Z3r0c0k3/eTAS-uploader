import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values: { tag, apk, previous, output } } = parseArgs({
  options: {
    tag: { type: "string" },
    apk: { type: "string" },
    previous: { type: "string" },
    output: { type: "string" },
  },
});

// Gradle and the release manifest share the same version source.
const { version, androidVersionCode: versionCode } = JSON.parse(
  readFileSync(new URL("../../app/package.json", import.meta.url), "utf8"),
);
const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
if (typeof version !== "string" || version.length > 64 || !stableVersion.test(version) || tag !== `v${version}`) {
  throw new Error("Expected --tag vMAJOR.MINOR.PATCH matching app/package.json");
}
if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > 2_100_000_000) {
  throw new Error("Invalid androidVersionCode in app/package.json");
}

if (previous) {
  const prior = JSON.parse(readFileSync(previous, "utf8"));
  if (!Number.isInteger(prior.versionCode) || prior.versionCode < 1 || versionCode <= prior.versionCode) {
    throw new Error("androidVersionCode must exceed the previous Android release");
  }
}

if (apk) {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (!sdk) throw new Error("Set ANDROID_HOME to the Android SDK directory");
  const aapt = join(sdk, "build-tools", "35.0.0", process.platform === "win32" ? "aapt.exe" : "aapt");
  const info = execFileSync(aapt, ["dump", "badging", apk], { encoding: "utf8" });
  const expected = `package: name='kr.zerocoke.etasuploader' versionCode='${versionCode}' versionName='${version}'`;
  if (!info.startsWith(expected) || /^application-debuggable\b/m.test(info)) {
    throw new Error("Expected a non-debuggable kr.zerocoke.etasuploader APK matching app/package.json");
  }
}

if (output) {
  if (!apk) throw new Error("--output requires --apk");
  const bytes = readFileSync(apk);
  if (!bytes.length || bytes.length > 256 * 1024 * 1024) {
    throw new Error("The update client only accepts APKs up to 256 MiB");
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const manifest = { version, versionCode, size: bytes.length, sha256 };
  writeFileSync(output, JSON.stringify(manifest, null, 2) + "\n");
}
