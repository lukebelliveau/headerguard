import { detectProfileConflicts } from '../core/conflictDetector';
import { t } from '../core/i18n';
import { compileProfilesToDnrRules, sortProfilesByPriority } from '../core/ruleCompiler';
import type { CompileResult, HeaderGuardState, ProfileConflict } from '../types/models';
import type { ExtensionRuntimeAdapter } from './runtimeAdapter';

export const INACTIVE_BADGE_COLOR = '#64748b';

export interface SyncReport {
  syncedAt: string;
  globalEnabled: boolean;
  activeProfileCount: number;
  removedRuleCount: number;
  addedRuleCount: number;
  badgeText: string;
  badgeColor: string;
  compileResult: CompileResult;
  conflicts: ProfileConflict[];
}

export class HeaderGuardSyncController {
  private readonly adapter: ExtensionRuntimeAdapter;
  private inFlight: Promise<SyncReport> | null = null;
  private queuedPromise: Promise<SyncReport> | null = null;
  private pendingState: HeaderGuardState | null | undefined = undefined;
  private lastReport: SyncReport | null = null;

  constructor(adapter: ExtensionRuntimeAdapter) {
    this.adapter = adapter;
  }

  getLastReport(): SyncReport | null {
    return this.lastReport;
  }

  /**
   * Single-flight tail-coalescing serializer: if multiple profile toggles arrive
   * while an updateDynamicRules call is in-flight, they coalesce into one follow-up
   * sync using the latest state so Chrome/Edge never sees out-of-order updates.
   */
  sync(stateOverride?: HeaderGuardState): Promise<SyncReport> {
    if (this.inFlight) {
      this.pendingState = stateOverride ?? null;
      if (!this.queuedPromise) {
        this.queuedPromise = this.inFlight.then(() => {
          const next = this.pendingState;
          this.pendingState = undefined;
          this.queuedPromise = null;
          return this.sync(next ?? undefined);
        });
      }
      return this.queuedPromise;
    }

    this.inFlight = this.runSync(stateOverride).finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async runSync(stateOverride?: HeaderGuardState): Promise<SyncReport> {
    const state = stateOverride ?? (await this.adapter.loadState());
    const maxDynamicRules = this.adapter.getMaxDynamicRules();
    const maxRegexRules = this.adapter.getMaxRegexRules();

    const existingRules = await this.adapter.getDynamicRules();
    const removeRuleIds = existingRules.map((rule) => rule.id);

    if (!state.globalEnabled) {
      const emptyCompile = compileProfilesToDnrRules([], {
        maxDynamicRules,
        maxRegexRules,
      });

      if (removeRuleIds.length > 0) {
        await this.adapter.updateDynamicRules({
          removeRuleIds,
          addRules: [],
        });
      }

      const badgeText = t('badgePausedText');
      const badgeColor = INACTIVE_BADGE_COLOR;
      await Promise.all([
        this.adapter.setBadgeText(badgeText),
        this.adapter.setBadgeBackgroundColor(badgeColor),
        this.adapter.setBadgeTitle(t('badgeTitlePaused')),
      ]);

      const report: SyncReport = {
        syncedAt: new Date().toISOString(),
        globalEnabled: false,
        activeProfileCount: 0,
        removedRuleCount: removeRuleIds.length,
        addedRuleCount: 0,
        badgeText,
        badgeColor,
        compileResult: emptyCompile,
        conflicts: [],
      };
      this.lastReport = report;
      return report;
    }

    const compileResult = compileProfilesToDnrRules(state.profiles, {
      maxDynamicRules,
      maxRegexRules,
    });
    const conflicts = detectProfileConflicts(state.profiles);

    // Atomic single updateDynamicRules call: removals and additions happen together
    // with zero race window where requests escape header modification.
    await this.adapter.updateDynamicRules({
      removeRuleIds,
      addRules: compileResult.rules,
    });

    const activeProfiles = sortProfilesByPriority(state.profiles.filter((p) => p.enabled));
    const activeRuleCount = compileResult.rules.length;
    const badgeText = activeRuleCount > 0 ? String(activeRuleCount) : '';
    const primaryProfile = activeProfiles[0];
    const badgeColor =
      activeRuleCount > 0 && primaryProfile?.color
        ? primaryProfile.color
        : INACTIVE_BADGE_COLOR;

    const titleParts = [
      activeRuleCount > 0
        ? t('badgeTitleActive', [
            activeProfiles.length === 1
              ? t('badgeTitleProfilesOne')
              : t('badgeTitleProfilesMany', [String(activeProfiles.length)]),
            activeRuleCount === 1
              ? t('badgeTitleRulesOne')
              : t('badgeTitleRulesMany', [String(activeRuleCount)]),
          ])
        : t('badgeTitleNoActiveRules'),
    ];
    if (conflicts.length > 0) {
      titleParts.push(
        conflicts.length === 1
          ? t('badgeConflictOne')
          : t('badgeConflictMany', [String(conflicts.length)])
      );
    }

    await Promise.all([
      this.adapter.setBadgeText(badgeText),
      this.adapter.setBadgeBackgroundColor(badgeColor),
      this.adapter.setBadgeTitle(titleParts.join(' • ')),
    ]);

    const report: SyncReport = {
      syncedAt: new Date().toISOString(),
      globalEnabled: true,
      activeProfileCount: activeProfiles.length,
      removedRuleCount: removeRuleIds.length,
      addedRuleCount: compileResult.rules.length,
      badgeText,
      badgeColor,
      compileResult,
      conflicts,
    };
    this.lastReport = report;
    return report;
  }
}
