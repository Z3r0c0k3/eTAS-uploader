import { Preferences } from "@capacitor/preferences";

import type { AppSettings } from "./types";
import { getSecureToken, removeSecureToken, setSecureToken } from "./secure-token";

const SETTINGS_KEY = "etas.settings.v1";
let pending: Promise<void> = Promise.resolve();

// A slow preference write must finish before a later logout can remove this session.
function write(action: () => Promise<void>): Promise<void> {
  const result = pending.then(action);
  pending = result.catch(() => undefined);
  return result;
}

export async function loadSettings(): Promise<AppSettings | null> {
  await pending;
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

export function saveSettings(settings: AppSettings): Promise<void> {
  return write(async () => {
    const { token, serverUrl, deviceName, defaultAccountId, transmitEnabled } = settings;
    await setSecureToken(token);
    await Preferences.set({
      key: SETTINGS_KEY,
      value: JSON.stringify({ serverUrl, deviceName, defaultAccountId, transmitEnabled }),
    });
  });
}

export function clearSettings(): Promise<void> {
  return write(async () => {
    try {
      await removeSecureToken();
    } finally {
      await Preferences.remove({ key: SETTINGS_KEY });
    }
  });
}
