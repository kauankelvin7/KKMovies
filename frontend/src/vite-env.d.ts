/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface KKMoviesTVBridge {
  setPlayerActive(active: boolean, title: string, isLive: boolean): void;
  openNativePlayer(url: string, title: string, isLive: boolean, referer: string): void;
  tapCenter(): void;
  onNativePlayerClosed?: (reason: 'user' | 'error') => void;
  onBackPressed?: () => void;
}

interface Window {
  KKMoviesTV?: KKMoviesTVBridge;
}

declare const __APP_VERSION__: string;
