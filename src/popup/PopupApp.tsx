import React, { useEffect, useState } from 'react';
import { generateCurlCommand, profileMatchesUrl } from '../core/curlExport';
import { AuthPresetQuickAdd } from '../ui/components/AuthPresetQuickAdd';
import { ConflictBanner } from '../ui/components/ConflictBanner';
import { HeaderRowEditor } from '../ui/components/HeaderRowEditor';
import { QueryParamRowEditor } from '../ui/components/QueryParamRowEditor';
import { useHeaderGuardState } from '../ui/hooks/useHeaderGuardState';
import { t } from '../ui/i18n';

type QuickTab = 'req' | 'resp' | 'auth' | 'query';

export const PopupApp: React.FC = () => {
  const {
    state,
    selectedProfile,
    compiled,
    conflicts,
    setGlobalEnabled,
    selectProfile,
    toggleProfile,
    updateProfile,
    addProfile,
  } = useHeaderGuardState();

  const [quickTab, setQuickTab] = useState<QuickTab>('req');
  const [activeTabUrl, setActiveTabUrl] = useState<string | null>(null);
  const [curlStatus, setCurlStatus] = useState<string | null>(null);

  useEffect(() => {
    if (typeof chrome !== 'undefined' && chrome.tabs?.query) {
      chrome.tabs
        .query({ active: true, currentWindow: true })
        .then((tabs) => {
          const url = tabs[0]?.url;
          if (url && /^https?:\/\//i.test(url)) {
            setActiveTabUrl(url);
          }
        })
        .catch(() => {
          // Non-http tab or restricted page
        });
    }
  }, []);

  const openSettings = () => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    } else {
      window.open('options.html', '_blank');
    }
  };

  const handleCopyCurl = async () => {
    const targetUrl = activeTabUrl ?? 'https://example.com/';
    try {
      const { command, resolved } = generateCurlCommand(
        targetUrl,
        state.globalEnabled ? state.profiles : []
      );
      await navigator.clipboard.writeText(command);
      setCurlStatus(
        resolved.headers.length > 0
          ? t('popupCopiedCurlCount', [String(resolved.headers.length)])
          : t('popupCopiedCurlNoHeaders')
      );
      setTimeout(() => setCurlStatus(null), 2200);
    } catch {
      setCurlStatus(t('commonClipboardUnavailable'));
      setTimeout(() => setCurlStatus(null), 2200);
    }
  };

  let activeHost: string | null = null;
  if (activeTabUrl) {
    try {
      activeHost = new URL(activeTabUrl).hostname.toLowerCase();
    } catch {
      activeHost = null;
    }
  }

  const profileScoped =
    selectedProfile !== null &&
    (selectedProfile.scope.includeDomains.length > 0 ||
      selectedProfile.scope.excludeDomains.length > 0 ||
      Boolean(selectedProfile.scope.urlFilter?.trim()) ||
      Boolean(selectedProfile.scope.regexFilter?.trim()));

  const matchesCurrentTab =
    selectedProfile !== null && activeTabUrl !== null
      ? profileMatchesUrl(selectedProfile, activeTabUrl)
      : true;

  const restrictToCurrentHost = () => {
    if (!selectedProfile || !activeHost) return;
    updateProfile(selectedProfile.id, (p) => ({
      ...p,
      scope: {
        ...p.scope,
        includeDomains: [activeHost!],
        excludeDomains: p.scope.excludeDomains.filter((d) => d !== activeHost),
      },
    }));
  };

  const addCurrentHostToScope = () => {
    if (!selectedProfile || !activeHost) return;
    updateProfile(selectedProfile.id, (p) => ({
      ...p,
      scope: {
        ...p.scope,
        includeDomains: p.scope.includeDomains.includes(activeHost!)
          ? p.scope.includeDomains
          : [...p.scope.includeDomains, activeHost!],
        excludeDomains: p.scope.excludeDomains.filter((d) => d !== activeHost),
      },
    }));
  };

  const clearScopeToAllSites = () => {
    if (!selectedProfile) return;
    updateProfile(selectedProfile.id, (p) => ({
      ...p,
      scope: {
        ...p.scope,
        includeDomains: [],
        excludeDomains: [],
        urlFilter: undefined,
        regexFilter: undefined,
      },
    }));
  };

  const reqCount =
    selectedProfile?.requestHeaders.filter((h) => h.enabled && h.name.trim()).length ?? 0;
  const respCount =
    selectedProfile?.responseHeaders.filter((h) => h.enabled && h.name.trim()).length ?? 0;
  const authCount = selectedProfile?.authPresets.filter((a) => a.enabled).length ?? 0;
  const queryCount =
    selectedProfile?.queryParams.filter((q) => q.enabled && q.key.trim()).length ?? 0;

  const activeHeaderRuleCount = state.profiles
    .filter((p) => p.enabled)
    .reduce(
      (sum, p) =>
        sum +
        p.requestHeaders.filter((h) => h.enabled && h.name.trim()).length +
        p.responseHeaders.filter((h) => h.enabled && h.name.trim()).length +
        p.authPresets.filter((a) => a.enabled).length +
        p.queryParams.filter((q) => q.enabled && q.key.trim()).length,
      0
    );

  return (
    <div className="popup-shell">
      <header className="popup-header">
        <span className="popup-brand">HeaderGuard</span>
        <div className="field-row" style={{ gap: 10 }}>
          <button
            type="button"
            className="btn-ghost btn-xs"
            onClick={() => setGlobalEnabled(!state.globalEnabled)}
            aria-label={t('popupMasterSwitchAria')}
          >
            {state.globalEnabled ? t('popupPauseAll') : t('popupResume')}
          </button>
          <button
            type="button"
            className="btn-ghost btn-xs"
            onClick={openSettings}
          >
            {t('popupSettings')}
          </button>
        </div>
      </header>

      <div className="popup-profile-bar">
        {selectedProfile && (
          <span
            className="color-dot"
            style={{
              background:
                state.globalEnabled && selectedProfile.enabled
                  ? selectedProfile.color
                  : 'var(--border-strong)',
            }}
          />
        )}
        <select
          className="profile-select"
          value={selectedProfile?.id ?? ''}
          onChange={(e) => selectProfile(e.target.value)}
          aria-label={t('popupActiveProfileAria')}
        >
          {state.profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.enabled ? p.name : t('popupProfileOffOption', [p.name])}
            </option>
          ))}
        </select>
        {selectedProfile && (
          <button
            type="button"
            className={`toggle ${selectedProfile.enabled ? 'on' : ''}`}
            onClick={() => toggleProfile(selectedProfile.id)}
            title={
              selectedProfile.enabled
                ? t('popupDisableProfileTitle')
                : t('popupEnableProfileTitle')
            }
            aria-label={t('popupToggleProfileAria', [selectedProfile.name])}
          >
            <span className="toggle-knob" />
          </button>
        )}
        <button
          type="button"
          className="btn btn-xs"
          onClick={() => addProfile()}
          title={t('popupNewProfileTitle')}
        >
          +
        </button>
      </div>

      {selectedProfile && activeHost && (
        <div
          className={`scope-strip ${
            state.globalEnabled && selectedProfile.enabled && !matchesCurrentTab ? 'mismatch' : ''
          }`}
        >
          <div className="scope-strip-info truncate">
            <span
              className={`status-dot ${
                !state.globalEnabled || !selectedProfile.enabled
                  ? ''
                  : matchesCurrentTab
                    ? 'ok'
                    : 'warn'
              }`}
            />
            <span className="truncate">
              {!state.globalEnabled
                ? t('commonPaused')
                : !selectedProfile.enabled
                  ? t('popupProfileOff')
                  : matchesCurrentTab
                    ? profileScoped
                      ? t('popupMatchesHost', [activeHost])
                      : t('popupAllSitesHost', [activeHost])
                    : t('popupScopedSkips', [
                        selectedProfile.scope.includeDomains.join(', ') || t('popupOtherUrls'),
                        activeHost,
                      ])}
            </span>
          </div>
          <div className="scope-strip-actions">
            {!profileScoped ? (
              <button type="button" className="btn-link" onClick={restrictToCurrentHost}>
                {t('popupOnlyThisSite')}
              </button>
            ) : !matchesCurrentTab ? (
              <>
                <button type="button" className="btn-link" onClick={addCurrentHostToScope}>
                  + {t('popupMatchSite')}
                </button>
                <button type="button" className="btn-link" onClick={clearScopeToAllSites}>
                  {t('commonAllSites')}
                </button>
              </>
            ) : (
              <button type="button" className="btn-link" onClick={clearScopeToAllSites}>
                {t('commonAllSites')}
              </button>
            )}
          </div>
        </div>
      )}

      {selectedProfile && (
        <nav className="inline-tabs">
          <button
            type="button"
            className={`inline-tab ${quickTab === 'req' ? 'active' : ''}`}
            onClick={() => setQuickTab('req')}
          >
            {t('popupTabRequest')}
            {reqCount > 0 && <span className="tab-count">{reqCount}</span>}
          </button>
          <button
            type="button"
            className={`inline-tab ${quickTab === 'resp' ? 'active' : ''}`}
            onClick={() => setQuickTab('resp')}
          >
            {t('popupTabResponse')}
            {respCount > 0 && <span className="tab-count">{respCount}</span>}
          </button>
          <button
            type="button"
            className={`inline-tab ${quickTab === 'auth' ? 'active' : ''}`}
            onClick={() => setQuickTab('auth')}
          >
            {t('popupTabAuth')}
            {authCount > 0 && <span className="tab-count">{authCount}</span>}
          </button>
          <button
            type="button"
            className={`inline-tab ${quickTab === 'query' ? 'active' : ''}`}
            onClick={() => setQuickTab('query')}
          >
            {t('popupTabQuery')}
            {queryCount > 0 && <span className="tab-count">{queryCount}</span>}
          </button>
        </nav>
      )}

      <main className="popup-content">
        <ConflictBanner conflicts={conflicts} compact />

        {selectedProfile && quickTab === 'req' && (
          <HeaderRowEditor
            title={t('commonRequestHeaders')}
            headers={selectedProfile.requestHeaders}
            compact
            hideTitle
            namePlaceholder={t('popupHeaderNamePlaceholder')}
            valuePlaceholder={t('commonValuePlaceholder')}
            onChange={(requestHeaders) =>
              updateProfile(selectedProfile.id, (p) => ({ ...p, requestHeaders }))
            }
          />
        )}

        {selectedProfile && quickTab === 'resp' && (
          <HeaderRowEditor
            title={t('commonResponseHeaders')}
            headers={selectedProfile.responseHeaders}
            compact
            hideTitle
            namePlaceholder="Access-Control-Allow-Origin"
            valuePlaceholder="*"
            onChange={(responseHeaders) =>
              updateProfile(selectedProfile.id, (p) => ({ ...p, responseHeaders }))
            }
          />
        )}

        {selectedProfile && quickTab === 'auth' && (
          <AuthPresetQuickAdd
            presets={selectedProfile.authPresets}
            compact
            onChange={(authPresets) =>
              updateProfile(selectedProfile.id, (p) => ({ ...p, authPresets }))
            }
          />
        )}

        {selectedProfile && quickTab === 'query' && (
          <QueryParamRowEditor
            params={selectedProfile.queryParams}
            compact
            hideTitle
            onChange={(queryParams) =>
              updateProfile(selectedProfile.id, (p) => ({ ...p, queryParams }))
            }
          />
        )}
      </main>

      <footer className="popup-footer">
        <button type="button" className="btn-link" onClick={handleCopyCurl}>
          {curlStatus ?? t('popupCopyCurl')}
        </button>
        <span className="dim">
          {!state.globalEnabled
            ? t('commonPaused')
            : compiled.diagnostics.length > 0
              ? compiled.diagnostics.length === 1
                ? t('popupInvalidRuleOne')
                : t('popupInvalidRulesMany', [String(compiled.diagnostics.length)])
              : activeHeaderRuleCount === 0
                ? t('popupNoActiveOverrides')
                : activeHeaderRuleCount === 1
                  ? t('popupOverrideOne')
                  : t('popupOverridesMany', [String(activeHeaderRuleCount)])}
        </span>
      </footer>
    </div>
  );
};
