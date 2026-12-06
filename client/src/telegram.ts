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

/**
 * Open a web page outside the game: Telegram's in-app browser in the Mini App, a new tab elsewhere.
 * Returns false when the browser refused the tab - always the case inside Tamamo's player, whose
 * sandboxed iframe allows no pop-ups - so the caller can offer the link another way.
 * (Not opened with 'noopener', which makes window.open return null even when it worked.)
 */
export function openExternal(url: string): boolean {
  if (tg?.openLink) {
    tg.openLink(url);
    return true;
  }
  try {
    const tab = window.open(url, '_blank');
    if (!tab) return false;
    tab.opener = null; // the token page has no business with this window
    return true;
  } catch {
    return false;
  }
}

/** Copy text from a tap. The async clipboard needs a permission a cross-site iframe is not given, so fall back to a selected textarea. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}
