/// <reference types="vite/client" />
interface ImportMetaEnv {
  /** Web build only: cloud address relative to the site, e.g. /pos-api (skips the 连接云端 screen). */
  readonly VITE_DEFAULT_CLOUD?: string;
}
