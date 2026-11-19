interface LingqDesktopBridge {
  readonly platform: string;
  openExternalAuth(url: string): Promise<boolean>;
}

interface Window {
  readonly lingqDesktop?: LingqDesktopBridge;
}
