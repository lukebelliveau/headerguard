import { useCallback, useEffect, useMemo, useState } from 'react';
import { detectProfileConflicts } from '../../core/conflictDetector';
import { createDefaultState, createEmptyProfile, createId } from '../../core/defaults';
import { compileProfilesToDnrRules } from '../../core/ruleCompiler';
import { t } from '../../core/i18n';
import {
  loadHeaderGuardState,
  saveHeaderGuardState,
  subscribeHeaderGuardState,
} from '../../core/storage';
import type { HeaderGuardState, Profile } from '../../types/models';

export function useHeaderGuardState() {
  const [state, setState] = useState<HeaderGuardState>(() => createDefaultState());
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    loadHeaderGuardState().then((initial) => {
      if (active) {
        setState(initial);
        setLoaded(true);
      }
    });

    const unsubscribe = subscribeHeaderGuardState((next) => {
      if (active) {
        setState(next);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const commit = useCallback((updater: (prev: HeaderGuardState) => HeaderGuardState) => {
    setState((prev) => {
      const next = updater(prev);
      void saveHeaderGuardState(next);
      return next;
    });
  }, []);

  const setGlobalEnabled = useCallback(
    (globalEnabled: boolean) => {
      commit((prev) => ({ ...prev, globalEnabled }));
    },
    [commit]
  );

  const selectProfile = useCallback(
    (profileId: string) => {
      commit((prev) => ({ ...prev, selectedProfileId: profileId }));
    },
    [commit]
  );

  const toggleProfile = useCallback(
    (profileId: string) => {
      commit((prev) => ({
        ...prev,
        profiles: prev.profiles.map((p) =>
          p.id === profileId
            ? { ...p, enabled: !p.enabled, updatedAt: new Date().toISOString() }
            : p
        ),
      }));
    },
    [commit]
  );

  const updateProfile = useCallback(
    (profileId: string, updater: (profile: Profile) => Profile) => {
      commit((prev) => ({
        ...prev,
        profiles: prev.profiles.map((p) =>
          p.id === profileId
            ? { ...updater(p), updatedAt: new Date().toISOString() }
            : p
        ),
      }));
    },
    [commit]
  );

  const addProfile = useCallback(
    (name?: string) => {
      commit((prev) => {
        const maxPriority = prev.profiles.reduce((max, p) => Math.max(max, p.priority), 0);
        const created = createEmptyProfile(
          name || t('profileDefaultName', [String(prev.profiles.length + 1)]),
          maxPriority + 10,
          prev.profiles.length
        );
        return {
          ...prev,
          selectedProfileId: created.id,
          profiles: [created, ...prev.profiles],
        };
      });
    },
    [commit]
  );

  const duplicateProfile = useCallback(
    (profileId: string) => {
      commit((prev) => {
        const source = prev.profiles.find((p) => p.id === profileId);
        if (!source) return prev;
        const now = new Date().toISOString();
        const copy: Profile = {
          ...structuredClone(source),
          id: createId('prof'),
          name: t('profileCopyName', [source.name]),
          enabled: false,
          priority: Math.max(1, source.priority - 1),
          createdAt: now,
          updatedAt: now,
        };
        return {
          ...prev,
          selectedProfileId: copy.id,
          profiles: [copy, ...prev.profiles],
        };
      });
    },
    [commit]
  );

  const deleteProfile = useCallback(
    (profileId: string) => {
      commit((prev) => {
        const remaining = prev.profiles.filter((p) => p.id !== profileId);
        const nextSelected =
          prev.selectedProfileId === profileId
            ? (remaining[0]?.id ?? null)
            : prev.selectedProfileId;
        return {
          ...prev,
          selectedProfileId: nextSelected,
          profiles: remaining,
        };
      });
    },
    [commit]
  );

  const importProfiles = useCallback(
    (incoming: Profile[], mode: 'merge' | 'replace') => {
      commit((prev) => {
        const nextProfiles =
          mode === 'replace' ? incoming : [...incoming, ...prev.profiles];
        return {
          ...prev,
          selectedProfileId: incoming[0]?.id ?? nextProfiles[0]?.id ?? null,
          profiles: nextProfiles,
        };
      });
    },
    [commit]
  );

  const compiled = useMemo(
    () =>
      compileProfilesToDnrRules(state.globalEnabled ? state.profiles : []),
    [state.globalEnabled, state.profiles]
  );

  const conflicts = useMemo(
    () => (state.globalEnabled ? detectProfileConflicts(state.profiles) : []),
    [state.globalEnabled, state.profiles]
  );

  const selectedProfile = useMemo(
    () =>
      state.profiles.find((p) => p.id === state.selectedProfileId) ??
      state.profiles[0] ??
      null,
    [state.profiles, state.selectedProfileId]
  );

  return {
    state,
    loaded,
    selectedProfile,
    compiled,
    conflicts,
    setGlobalEnabled,
    selectProfile,
    toggleProfile,
    updateProfile,
    addProfile,
    duplicateProfile,
    deleteProfile,
    importProfiles,
  };
}
