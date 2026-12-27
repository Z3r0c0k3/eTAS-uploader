export interface AdSlotConfiguration {
  targetUrl: string;
  imageUrl?: string;
  alt: string;
}

export function adSlotConfig(
  env: ImportMetaEnv = import.meta.env,
): AdSlotConfiguration | undefined {
  const targetUrl = env.VITE_AD_SUBMIT_TARGET_URL?.trim();
  const imageUrl = env.VITE_AD_SUBMIT_IMAGE_URL?.trim();
  const alt = env.VITE_AD_SUBMIT_ALT?.trim() || "제휴 안내";

  if (!targetUrl || !isSecureUrl(targetUrl)) return undefined;
  if (imageUrl && !isSecureUrl(imageUrl)) return undefined;
  return { targetUrl, imageUrl: imageUrl || undefined, alt };
}

function isSecureUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}
