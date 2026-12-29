import type { ShuohuaBridge } from '../preload/index';

declare global {
  interface Window {
    shuohua: ShuohuaBridge;
  }
}

export {};
