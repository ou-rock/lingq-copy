/** Let the desktop profile persist appearance changes across its ephemeral HTTP origins. */
export function notifyDesktopAppearance(): void {
  if (typeof window !== 'undefined' && window.lingqDesktop) {
    window.dispatchEvent(new Event('lingq:appearance-changed'));
  }
}
