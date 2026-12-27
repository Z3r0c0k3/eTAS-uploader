/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_AD_SUBMIT_TARGET_URL?: string;
  readonly VITE_AD_SUBMIT_IMAGE_URL?: string;
  readonly VITE_AD_SUBMIT_ALT?: string;
  readonly [key: string]: string | boolean | undefined;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
