import { STORAGE_KEY } from '../core/storage';
import type { HeaderGuardState } from '../types/models';
import { createChromeRuntimeAdapter } from './runtimeAdapter';
import { HeaderGuardSyncController } from './syncEngine';

export interface ServiceWorkerMessage {
  type: 'SYNC_NOW' | 'GET_SYNC_STATUS';
}

export function initializeServiceWorker(chromeApi: typeof chrome = chrome): HeaderGuardSyncController {
  const adapter = createChromeRuntimeAdapter(chromeApi);
  const controller = new HeaderGuardSyncController(adapter);

  const safeSync = (state?: HeaderGuardState) => {
    void controller.sync(state).catch((err) => {
      console.error('[HeaderGuard] Failed to sync declarativeNetRequest rules:', err);
    });
  };

  chromeApi.runtime.onInstalled.addListener(() => {
    safeSync();
  });

  chromeApi.runtime.onStartup.addListener(() => {
    safeSync();
  });

  chromeApi.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    const change = changes[STORAGE_KEY];
    if (change?.newValue && typeof change.newValue === 'object') {
      safeSync(change.newValue as HeaderGuardState);
    }
  });

  chromeApi.runtime.onMessage.addListener((message: ServiceWorkerMessage, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') return false;

    if (message.type === 'SYNC_NOW') {
      controller
        .sync()
        .then((report) => sendResponse({ ok: true, report }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      return true;
    }

    if (message.type === 'GET_SYNC_STATUS') {
      sendResponse({ ok: true, report: controller.getLastReport() });
      return false;
    }

    return false;
  });

  return controller;
}

// Auto-bootstrap when executing inside the MV3 extension service worker runtime
if (typeof chrome !== 'undefined' && chrome.runtime && chrome.declarativeNetRequest) {
  initializeServiceWorker(chrome);
}
