import { Capacitor } from '@capacitor/core';

const STORAGE_KEY = 'dobbelen_offline_mode';

function defaultOfflineMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Capacitor.isNativePlatform() || navigator.onLine === false;
  } catch {
    return false;
  }
}

export function getOfflineMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
  } catch {
    /* ignore storage failures */
  }
  return defaultOfflineMode();
}

export function setOfflineMode(enabled: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    /* ignore storage failures */
  }
}
