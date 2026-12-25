import type { HeaderGuardState } from '../types/models';
import { createDefaultState } from './defaults';

export const STORAGE_KEY = 'headerguard_state';

function hasChromeStorage(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
}

export async function loadHeaderGuardState(): Promise<HeaderGuardState> {
  if (hasChromeStorage()) {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    const stored = result[STORAGE_KEY] as HeaderGuardState | undefined;
    if (stored && stored.schemaVersion === 1 && Array.isArray(stored.profiles)) {
      return stored;
    }
    const defaults = createDefaultState();
    await chrome.storage.local.set({ [STORAGE_KEY]: defaults });
    return defaults;
  }

  // Fallback for local Vite preview / non-extension browser context
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as HeaderGuardState;
      if (parsed && parsed.schemaVersion === 1 && Array.isArray(parsed.profiles)) {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return createDefaultState();
}

export async function saveHeaderGuardState(state: HeaderGuardState): Promise<void> {
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [STORAGE_KEY]: state });
    return;
  }
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
}

export function subscribeHeaderGuardState(
  callback: (next: HeaderGuardState) => void
): () => void {
  if (hasChromeStorage() && chrome.storage.onChanged) {
    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName !== 'local') return;
      const change = changes[STORAGE_KEY];
      if (change?.newValue && typeof change.newValue === 'object') {
        callback(change.newValue as HeaderGuardState);
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }
  return () => {};
}
