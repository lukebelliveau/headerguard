import { DEFAULT_MAX_DYNAMIC_RULES, DEFAULT_MAX_REGEX_RULES } from '../core/ruleCompiler';
import { createDefaultState } from '../core/defaults';
import { STORAGE_KEY } from '../core/storage';
import type { DnrRule, HeaderGuardState } from '../types/models';

export interface ExtensionRuntimeAdapter {
  getDynamicRules(): Promise<DnrRule[]>;
  updateDynamicRules(options: { removeRuleIds?: number[]; addRules?: DnrRule[] }): Promise<void>;
  getMaxDynamicRules(): number;
  getMaxRegexRules(): number;
  setBadgeText(text: string): Promise<void>;
  setBadgeBackgroundColor(color: string): Promise<void>;
  setBadgeTitle(title: string): Promise<void>;
  loadState(): Promise<HeaderGuardState>;
  saveState(state: HeaderGuardState): Promise<void>;
}

/**
 * Real Chrome & Microsoft Edge Manifest V3 runtime adapter.
 */
export function createChromeRuntimeAdapter(
  chromeApi: typeof chrome = chrome
): ExtensionRuntimeAdapter {
  return {
    async getDynamicRules(): Promise<DnrRule[]> {
      const existing = await chromeApi.declarativeNetRequest.getDynamicRules();
      return existing as unknown as DnrRule[];
    },

    async updateDynamicRules(options: {
      removeRuleIds?: number[];
      addRules?: DnrRule[];
    }): Promise<void> {
      const updateOptions: chrome.declarativeNetRequest.UpdateRuleOptions = {};
      if (options.removeRuleIds && options.removeRuleIds.length > 0) {
        updateOptions.removeRuleIds = options.removeRuleIds;
      }
      if (options.addRules && options.addRules.length > 0) {
        updateOptions.addRules =
          options.addRules as unknown as chrome.declarativeNetRequest.Rule[];
      }
      // Always execute the update call even if both arrays are empty? No-op if nothing to remove or add.
      if (!updateOptions.removeRuleIds && !updateOptions.addRules) {
        return;
      }
      await chromeApi.declarativeNetRequest.updateDynamicRules(updateOptions);
    },

    getMaxDynamicRules(): number {
      const quota = chromeApi.declarativeNetRequest?.MAX_NUMBER_OF_DYNAMIC_AND_SESSION_RULES;
      return typeof quota === 'number' && quota > 0 ? quota : DEFAULT_MAX_DYNAMIC_RULES;
    },

    getMaxRegexRules(): number {
      const quota = chromeApi.declarativeNetRequest?.MAX_NUMBER_OF_REGEX_RULES;
      return typeof quota === 'number' && quota > 0 ? quota : DEFAULT_MAX_REGEX_RULES;
    },

    async setBadgeText(text: string): Promise<void> {
      await chromeApi.action.setBadgeText({ text });
    },

    async setBadgeBackgroundColor(color: string): Promise<void> {
      await chromeApi.action.setBadgeBackgroundColor({ color });
      if (typeof chromeApi.action.setBadgeTextColor === 'function') {
        await chromeApi.action.setBadgeTextColor({ color: '#ffffff' });
      }
    },

    async setBadgeTitle(title: string): Promise<void> {
      await chromeApi.action.setTitle({ title });
    },

    async loadState(): Promise<HeaderGuardState> {
      const result = await chromeApi.storage.local.get(STORAGE_KEY);
      const stored = result[STORAGE_KEY] as HeaderGuardState | undefined;
      if (stored && stored.schemaVersion === 1 && Array.isArray(stored.profiles)) {
        return stored;
      }
      const defaults = createDefaultState();
      await chromeApi.storage.local.set({ [STORAGE_KEY]: defaults });
      return defaults;
    },

    async saveState(state: HeaderGuardState): Promise<void> {
      await chromeApi.storage.local.set({ [STORAGE_KEY]: state });
    },
  };
}
