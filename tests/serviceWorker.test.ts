import { describe, expect, it, vi } from 'vitest';
import { initializeServiceWorker } from '../src/background/serviceWorker';
import { INACTIVE_BADGE_COLOR } from '../src/background/syncEngine';
import { STORAGE_KEY } from '../src/core/storage';
import type { HeaderGuardState, Profile } from '../src/types/models';

function createMockChrome(initialState: HeaderGuardState) {
  let dynamicRules: chrome.declarativeNetRequest.Rule[] = [
    {
      id: 999999,
      priority: 1,
      action: { type: 'modifyHeaders' as chrome.declarativeNetRequest.RuleActionType },
      condition: {},
    },
  ];

  const storageData: Record<string, unknown> = {
    [STORAGE_KEY]: initialState,
  };

  const listeners = {
    onInstalled: [] as Array<() => void>,
    onStartup: [] as Array<() => void>,
    onStorageChanged: [] as Array<
      (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void
    >,
    onMessage: [] as Array<
      (message: unknown, sender: unknown, sendResponse: (res: unknown) => void) => boolean | void
    >,
  };

  const updateDynamicRulesSpy = vi.fn(
    async (opts: chrome.declarativeNetRequest.UpdateRuleOptions) => {
      const removeSet = new Set(opts.removeRuleIds ?? []);
      dynamicRules = dynamicRules.filter((r) => !removeSet.has(r.id));
      if (opts.addRules) {
        // Assert no duplicate IDs after atomic removal
        for (const r of opts.addRules) {
          if (dynamicRules.some((existing) => existing.id === r.id)) {
            throw new Error(`Duplicate DNR rule ID ${r.id}`);
          }
          dynamicRules.push(r);
        }
      }
    }
  );

  const setBadgeTextSpy = vi.fn(async () => {});
  const setBadgeBackgroundColorSpy = vi.fn(async () => {});
  const setBadgeTextColorSpy = vi.fn(async () => {});
  const setTitleSpy = vi.fn(async () => {});

  const mockChrome = {
    declarativeNetRequest: {
      MAX_NUMBER_OF_DYNAMIC_AND_SESSION_RULES: 5000,
      MAX_NUMBER_OF_REGEX_RULES: 1000,
      getDynamicRules: vi.fn(async () => [...dynamicRules]),
      updateDynamicRules: updateDynamicRulesSpy,
    },
    action: {
      setBadgeText: setBadgeTextSpy,
      setBadgeBackgroundColor: setBadgeBackgroundColorSpy,
      setBadgeTextColor: setBadgeTextColorSpy,
      setTitle: setTitleSpy,
    },
    storage: {
      local: {
        get: vi.fn(async (key: string) => ({ [key]: storageData[key] })),
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(storageData, items);
        }),
      },
      onChanged: {
        addListener: vi.fn((fn) => listeners.onStorageChanged.push(fn)),
      },
    },
    runtime: {
      onInstalled: { addListener: vi.fn((fn) => listeners.onInstalled.push(fn)) },
      onStartup: { addListener: vi.fn((fn) => listeners.onStartup.push(fn)) },
      onMessage: { addListener: vi.fn((fn) => listeners.onMessage.push(fn)) },
    },
  };

  return {
    mockChrome: mockChrome as unknown as typeof chrome,
    listeners,
    getDynamicRulesSnapshot: () => [...dynamicRules],
    spies: {
      updateDynamicRulesSpy,
      setBadgeTextSpy,
      setBadgeBackgroundColorSpy,
      setTitleSpy,
    },
  };
}

const activeProfile: Profile = {
  id: 'prof_sw_1',
  name: 'Staging API',
  color: '#3b82f6',
  enabled: true,
  priority: 40,
  requestHeaders: [
    { id: 'h1', enabled: true, operation: 'set', name: 'X-Env', value: 'staging' },
  ],
  responseHeaders: [],
  queryParams: [
    { id: 'q1', enabled: true, operation: 'set', key: 'debug', value: 'true' },
  ],
  authPresets: [],
  scope: { includeDomains: ['api.staging.example.com'], excludeDomains: [] },
  createdAt: '2026-12-25T13:00:00.000Z',
  updatedAt: '2026-12-25T13:00:00.000Z',
};

describe('MV3 background service worker sync', () => {
  it('atomically removes stale rules, adds compiled rules, and sets exact badge count & profile color', async () => {
    const initialState: HeaderGuardState = {
      schemaVersion: 1,
      globalEnabled: true,
      selectedProfileId: activeProfile.id,
      profiles: [activeProfile],
    };

    const { mockChrome, getDynamicRulesSnapshot, spies } = createMockChrome(initialState);
    const controller = initializeServiceWorker(mockChrome);

    const report = await controller.sync();

    expect(report.removedRuleCount).toBe(1);
    expect(report.addedRuleCount).toBe(2); // 1 modifyHeaders + 1 queryTransform redirect
    expect(spies.updateDynamicRulesSpy).toHaveBeenCalledTimes(1);

    const callArg = spies.updateDynamicRulesSpy.mock.calls[0]![0]!;
    expect(callArg.removeRuleIds).toEqual([999999]);
    expect(callArg.addRules).toHaveLength(2);
    expect(getDynamicRulesSnapshot()).toHaveLength(2);

    expect(spies.setBadgeTextSpy).toHaveBeenLastCalledWith({ text: '2' });
    expect(spies.setBadgeBackgroundColorSpy).toHaveBeenLastCalledWith({ color: '#3b82f6' });
  });

  it('reacts to chrome.storage.local changes and suspends rules cleanly when globalEnabled is false', async () => {
    const initialState: HeaderGuardState = {
      schemaVersion: 1,
      globalEnabled: true,
      selectedProfileId: activeProfile.id,
      profiles: [activeProfile],
    };

    const { mockChrome, listeners, getDynamicRulesSnapshot, spies } = createMockChrome(initialState);
    const controller = initializeServiceWorker(mockChrome);

    await controller.sync();
    expect(getDynamicRulesSnapshot()).toHaveLength(2);

    // Simulate user pausing HeaderGuard globally in Popup -> triggers chrome.storage.onChanged
    const pausedState: HeaderGuardState = {
      ...initialState,
      globalEnabled: false,
    };
    listeners.onStorageChanged[0]!(
      { [STORAGE_KEY]: { oldValue: initialState, newValue: pausedState } },
      'local'
    );

    // Wait for async listener sync to settle
    await new Promise((resolve) => setTimeout(resolve, 15));

    expect(getDynamicRulesSnapshot()).toHaveLength(0);
    expect(spies.setBadgeTextSpy).toHaveBeenLastCalledWith({ text: 'OFF' });
    expect(spies.setBadgeBackgroundColorSpy).toHaveBeenLastCalledWith({
      color: INACTIVE_BADGE_COLOR,
    });
    expect(controller.getLastReport()?.globalEnabled).toBe(false);
  });

  it('responds to SYNC_NOW and GET_SYNC_STATUS runtime messages', async () => {
    const initialState: HeaderGuardState = {
      schemaVersion: 1,
      globalEnabled: true,
      selectedProfileId: activeProfile.id,
      profiles: [activeProfile],
    };

    const { mockChrome, listeners } = createMockChrome(initialState);
    initializeServiceWorker(mockChrome);

    const syncRes = await new Promise<{ ok: boolean; report?: { addedRuleCount: number } }>(
      (resolve) => {
        const asyncChannel = listeners.onMessage[0]!(
          { type: 'SYNC_NOW' },
          {},
          (res) => resolve(res as { ok: boolean; report?: { addedRuleCount: number } })
        );
        expect(asyncChannel).toBe(true);
      }
    );
    expect(syncRes.ok).toBe(true);
    expect(syncRes.report?.addedRuleCount).toBe(2);

    let statusResponse: unknown = null;
    listeners.onMessage[0]!(
      { type: 'GET_SYNC_STATUS' },
      {},
      (res) => {
        statusResponse = res;
      }
    );
    expect((statusResponse as { ok: boolean }).ok).toBe(true);
  });

  it('coalesces rapid concurrent sync calls sequentially so final state wins without races', async () => {
    const stateA: HeaderGuardState = {
      schemaVersion: 1,
      globalEnabled: true,
      selectedProfileId: activeProfile.id,
      profiles: [activeProfile],
    };
    const stateB: HeaderGuardState = {
      ...stateA,
      profiles: [{ ...activeProfile, color: '#ef4444' }],
    };
    const stateC: HeaderGuardState = {
      ...stateA,
      profiles: [{ ...activeProfile, color: '#10b981', queryParams: [] }],
    };

    const { mockChrome, spies } = createMockChrome(stateA);
    const controller = initializeServiceWorker(mockChrome);

    // Fire 3 syncs concurrently in the same tick
    const [r1, r2, r3] = await Promise.all([
      controller.sync(stateA),
      controller.sync(stateB),
      controller.sync(stateC),
    ]);

    expect(r1.addedRuleCount).toBe(2);
    // r2 and r3 coalesced into a single follow-up sync applying stateC (1 rule, emerald color)
    expect(r2).toBe(r3);
    expect(r3.addedRuleCount).toBe(1);
    expect(r3.badgeColor).toBe('#10b981');
    expect(spies.updateDynamicRulesSpy).toHaveBeenCalledTimes(2);
  });
});
