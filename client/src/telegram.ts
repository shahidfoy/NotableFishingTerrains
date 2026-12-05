// Thin, defensive wrapper over the Telegram Mini App SDK (loaded from telegram.org in index.html).
// Everything degrades to no-ops in a normal browser so the game runs standalone during development.

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    Telegram?: { WebApp: any };
  }
}

const raw = window.Telegram?.WebApp;
/** Non-null only when actually launched inside Telegram. */
export const tg: any = raw && raw.initData ? raw : null;

export function initTelegram() {
  if (!tg) return;
  document.documentElement.classList.add('tg');
  tg.ready();
  tg.expand();
  // Vertical swipes would close the app while panning the camera.
  if (tg.isVersionAtLeast?.('7.7')) tg.disableVerticalSwipes();
  if (tg.isVersionAtLeast?.('6.1')) {
    tg.setHeaderColor('#9fd9d6');
    tg.setBackgroundColor('#9fd9d6');
  }
  // Edge-to-edge (Bot API 8.0+). Clients that refuse it fire fullscreenFailed and stay
  // expanded, which is the old behaviour. The HUD keeps clear of the overlaid Telegram
  // controls through --tg-content-safe-area-inset-*, which styles.css folds into --safe-top.
  if (tg.isVersionAtLeast?.('8.0') && !tg.isFullscreen) {
    try {
      tg.requestFullscreen?.();
    } catch {
      /* stays expanded */
    }
  }
}

type Impact = 'light' | 'medium' | 'heavy' | 'rigid' | 'soft';
export const haptic = {
  impact(style: Impact = 'light') {
    if (tg?.isVersionAtLeast?.('6.1')) tg.HapticFeedback.impactOccurred(style);
    else navigator.vibrate?.(style === 'heavy' ? 40 : 15);
  },
  notify(type: 'success' | 'error' | 'warning') {
    if (tg?.isVersionAtLeast?.('6.1')) tg.HapticFeedback.notificationOccurred(type);
    else navigator.vibrate?.(type === 'error' ? [30, 40, 30] : 25);
  },
};

export const backButton = {
  show(onClick: () => void) {
    if (!tg?.isVersionAtLeast?.('6.1')) return;
    tg.BackButton.offClick(backButton._handler);
    backButton._handler = onClick;
    tg.BackButton.onClick(onClick);
    tg.BackButton.show();
  },
  hide() {
    if (!tg?.isVersionAtLeast?.('6.1')) return;
    tg.BackButton.offClick(backButton._handler);
    tg.BackButton.hide();
  },
  _handler: () => {},
};

export const cloudStorageAvailable = () => !!tg?.isVersionAtLeast?.('6.9');

export function cloudGet(keys: string[]): Promise<Record<string, string>> {
  return new Promise((resolve, reject) =>
    tg.CloudStorage.getItems(keys, (err: unknown, values: Record<string, string>) => (err ? reject(err) : resolve(values ?? {}))),
  );
}

export function cloudSet(key: string, value: string): Promise<void> {
  return new Promise((resolve, reject) => tg.CloudStorage.setItem(key, value, (err: unknown) => (err ? reject(err) : resolve())));
}

/** Open a web page outside the game: Telegram's in-app browser in the Mini App, a new tab elsewhere. */
export function openExternal(url: string) {
  if (tg?.openLink) tg.openLink(url);
  else window.open(url, '_blank', 'noopener');
}
