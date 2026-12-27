import { describe, expect, it } from "vitest";

import { adSlotConfig } from "./ads";

describe("광고 슬롯 설정", () => {
  it("HTTPS 링크만 광고로 활성화한다", () => {
    const configured = adSlotConfig({
      VITE_AD_SUBMIT_TARGET_URL: "https://example.com/campaign",
      VITE_AD_SUBMIT_IMAGE_URL: "https://example.com/banner.png",
      VITE_AD_SUBMIT_ALT: "안전용품 할인",
    } as ImportMetaEnv);
    expect(configured).toEqual({
      targetUrl: "https://example.com/campaign",
      imageUrl: "https://example.com/banner.png",
      alt: "안전용품 할인",
    });
  });

  it("미설정 또는 HTTP 광고는 비활성화한다", () => {
    expect(adSlotConfig({} as ImportMetaEnv)).toBeUndefined();
    expect(adSlotConfig({
      VITE_AD_SUBMIT_TARGET_URL: "http://example.com",
    } as ImportMetaEnv)).toBeUndefined();
  });
});
