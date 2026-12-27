import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const windows = process.platform === "win32";
const env = { ...process.env };
if (windows && env.LOCALAPPDATA) {
  const android = join(env.LOCALAPPDATA, "Android");
  const tools = join(android, "eTAS-tools");
  const java = existsSync(tools) && readdirSync(tools).find(
    dir => dir.startsWith("jdk-21.") && existsSync(join(tools, dir, "bin", "java.exe")),
  );
  // Keep any machine-wide JDK used by other projects unchanged.
  if (java) env.JAVA_HOME = join(tools, java);
  if (!env.ANDROID_HOME && !env.ANDROID_SDK_ROOT && existsSync(join(android, "Sdk"))) {
    env.ANDROID_HOME = join(android, "Sdk");
  }
}

const [command, ...args] = windows
  ? ["cmd.exe", "/d", "/c", "gradlew.bat assembleDebug :app:testDebugUnitTest"]
  : ["./gradlew", "assembleDebug", ":app:testDebugUnitTest"];
const result = spawnSync(command, args, {
  cwd: new URL("../android/", import.meta.url), env, stdio: "inherit",
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
