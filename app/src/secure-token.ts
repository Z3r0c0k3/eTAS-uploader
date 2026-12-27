import { Capacitor, registerPlugin } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";

interface SecureTokenPlugin {
  get(): Promise<{ value: string }>;
  set(input: { value: string }): Promise<void>;
  remove(): Promise<void>;
}

const SecureToken = registerPlugin<SecureTokenPlugin>("SecureToken");
const WEB_TOKEN_KEY = "etas.device.token.web.v1";

export async function getSecureToken(): Promise<string> {
  if (Capacitor.isNativePlatform()) return (await SecureToken.get()).value;
  return (await Preferences.get({ key: WEB_TOKEN_KEY })).value ?? "";
}

export async function setSecureToken(value: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await SecureToken.set({ value });
    return;
  }
  await Preferences.set({ key: WEB_TOKEN_KEY, value });
}

export async function removeSecureToken(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await SecureToken.remove();
    return;
  }
  await Preferences.remove({ key: WEB_TOKEN_KEY });
}
