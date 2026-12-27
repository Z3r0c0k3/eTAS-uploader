import { Preferences } from "@capacitor/preferences";

import type { AppSettings } from "./types";
import { getSecureToken, removeSecureToken, setSecureToken } from "./secure-token";

const SETTINGS_KEY = "etas.settings.v1";

export async function loadSettings(): Promise<AppSettings | null> {
  const { value } = await Preferences.get({ key: SETTINGS_KEY });
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<AppSettings>;
    if (!parsed.serverUrl || !parsed.deviceName) return null;
    let token = await getSecureToken();
    if (!token && parsed.token) {
      token = parsed.token;
      await setSecureToken(token);
      await Preferences.set({
        key: SETTINGS_KEY,
        value: JSON.stringify({ ...parsed, token: undefined }),
      });
    }
    if (!token) return null;
    return {
      serverUrl: parsed.serverUrl,
      token,
      deviceName: parsed.deviceName,
      defaultAccountId: parsed.defaultAccountId ?? "",
      transmitEnabled: parsed.transmitEnabled ?? false,
    };
  } catch {
    return null;
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await setSecureToken(settings.token);
  const { token: _token, ...nonSecretSettings } = settings;
  await Preferences.set({ key: SETTINGS_KEY, value: JSON.stringify(nonSecretSettings) });
}

export async function clearSettings(): Promise<void> {
  await removeSecureToken();
  await Preferences.remove({ key: SETTINGS_KEY });
}
