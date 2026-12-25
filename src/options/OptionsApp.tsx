import React, { useMemo, useState } from 'react';
import { exportRedactedBundle } from '../core/cryptoVault';
import { generateCurlCommand, generateFetchSnippet } from '../core/curlExport';
import { PROFILE_COLORS } from '../core/defaults';
import { importProfilesFromJson } from '../core/importers';
import { normalizeDomain, validateDomain, validateRe2Regex } from '../core/validation';
import type { DnrResourceType, ImportResult } from '../types/models';
import { AuthPresetQuickAdd } from '../ui/components/AuthPresetQuickAdd';
import { ConflictBanner } from '../ui/components/ConflictBanner';
import { HeaderRowEditor } from '../ui/components/HeaderRowEditor';
import { QueryParamRowEditor } from '../ui/components/QueryParamRowEditor';
import { VaultModal } from '../ui/components/VaultModal';
import { useHeaderGuardState } from '../ui/hooks/useHeaderGuardState';

type WorkspaceTab = 'profile' | 'transfer' | 'debug';

const RESOURCE_TYPE_OPTIONS: Array<{ value: DnrResourceType; label: string }> = [
  { value: 'main_frame', label: 'Page' },
  { value: 'xmlhttprequest', label: 'Fetch / XHR' },
  { value: 'sub_frame', label: 'Iframe' },
  { value: 'script', label: 'Script' },
  { value: 'stylesheet', label: 'CSS' },
  { value: 'image', label: 'Image' },
  { value: 'font', label: 'Font' },
  { value: 'websocket', label: 'WebSocket' },
  { value: 'media', label: 'Media' },
  { value: 'other', label: 'Other' },
];

function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const OptionsApp: React.FC = () => {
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
    duplicateProfile,
    deleteProfile,
    importProfiles,
  } = useHeaderGuardState();

  const [tab, setTab] = useState<WorkspaceTab>('profile');
  const [vaultModalMode, setVaultModalMode] = useState<'export' | 'import' | null>(null);

  const [includeDomainInput, setIncludeDomainInput] = useState('');
  const [excludeDomainInput, setExcludeDomainInput] = useState('');
  const [domainError, setDomainError] = useState<string | null>(null);

  const [importText, setImportText] = useState('');
  const [importPreview, setImportPreview] = useState<ImportResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [curlUrl, setCurlUrl] = useState('https://httpbin.org/headers');
  const [curlMethod, setCurlMethod] = useState('GET');

  const redactedBundle = useMemo(
    () => exportRedactedBundle(state.profiles),
    [state.profiles]
  );

  const curlOutput = useMemo(() => {
    try {
      const curl = generateCurlCommand(
        curlUrl,
        state.globalEnabled ? state.profiles : [],
        { method: curlMethod, multiline: true }
      );
      const fetchSnippet = generateFetchSnippet(
        curlUrl,
        state.globalEnabled ? state.profiles : [],
        { method: curlMethod }
      );
      return { curl, fetchSnippet, error: null as string | null };
    } catch (err) {
      return {
        curl: null,
        fetchSnippet: null,
        error: err instanceof Error ? err.message : 'Invalid URL',
      };
    }
  }, [curlUrl, curlMethod, state.globalEnabled, state.profiles]);

  const handleAddDomain = (kind: 'include' | 'exclude') => {
    if (!selectedProfile) return;
    const raw = kind === 'include' ? includeDomainInput : excludeDomainInput;
    const normalized = normalizeDomain(raw);
    const check = validateDomain(normalized);
    if (!check.valid) {
      setDomainError(check.error ?? 'Invalid domain');
      return;
    }
    setDomainError(null);

    updateProfile(selectedProfile.id, (p) => {
      const list = kind === 'include' ? p.scope.includeDomains : p.scope.excludeDomains;
      if (list.includes(normalized)) return p;
      return {
        ...p,
        scope: {
          ...p.scope,
          [kind === 'include' ? 'includeDomains' : 'excludeDomains']: [...list, normalized],
        },
      };
    });

    if (kind === 'include') setIncludeDomainInput('');
    else setExcludeDomainInput('');
  };

  const handleRemoveDomain = (kind: 'include' | 'exclude', domain: string) => {
    if (!selectedProfile) return;
    updateProfile(selectedProfile.id, (p) => ({
      ...p,
      scope: {
        ...p.scope,
        [kind === 'include' ? 'includeDomains' : 'excludeDomains']: (kind === 'include'
          ? p.scope.includeDomains
          : p.scope.excludeDomains
        ).filter((d) => d !== domain),
      },
    }));
  };

  const handleToggleResourceType = (rt: DnrResourceType) => {
    if (!selectedProfile) return;
    updateProfile(selectedProfile.id, (p) => {
      const current = p.scope.resourceTypes ?? [];
      const next = current.includes(rt)
        ? current.filter((t) => t !== rt)
        : [...current, rt];
      return {
        ...p,
        scope: {
          ...p.scope,
          resourceTypes: next.length > 0 ? next : undefined,
        },
      };
    });
  };

  const handleInspectImport = (text: string) => {
    setImportText(text);
    setImportNotice(null);
    if (!text.trim()) {
      setImportPreview(null);
      setImportError(null);
      return;
    }
    try {
      const result = importProfilesFromJson(text);
      setImportPreview(result);
      setImportError(null);
    } catch (err) {
      setImportPreview(null);
      setImportError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => handleInspectImport(String(reader.result ?? ''));
    reader.readAsText(file);
  };

  const handleCommitImport = (mode: 'merge' | 'replace') => {
    if (!importPreview) return;
    importProfiles(importPreview.profiles, mode);
    setImportNotice(
      `Imported ${importPreview.stats.profileCount} profile(s) from ${importPreview.sourceFormat}.`
    );
    setImportPreview(null);
    setImportText('');
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyFeedback(`Copied ${label}`);
      setTimeout(() => setCopyFeedback(null), 2000);
    } catch {
      setCopyFeedback('Clipboard unavailable');
      setTimeout(() => setCopyFeedback(null), 2000);
    }
  };

  const regexValidation =
    selectedProfile?.scope.regexFilter && selectedProfile.scope.regexFilter.trim()
      ? validateRe2Regex(selectedProfile.scope.regexFilter)
      : { valid: true };

  return (
    <div className="options-shell">
      <aside className="options-sidebar">
        <div className="sidebar-brand">
          <span className="popup-brand">HeaderGuard</span>
          <button
            type="button"
            className={`toggle ${state.globalEnabled ? 'on' : ''}`}
            onClick={() => setGlobalEnabled(!state.globalEnabled)}
            title={state.globalEnabled ? 'Pause all rules' : 'Resume rules'}
            aria-label="Toggle HeaderGuard"
          >
            <span className="toggle-knob" />
          </button>
        </div>

        <div className="section-head" style={{ marginBottom: 0, padding: '0 4px' }}>
          <span className="muted" style={{ fontSize: 11.5, fontWeight: 500 }}>
            Profiles
          </span>
          <button type="button" className="btn-link" onClick={() => addProfile()}>
            + New
          </button>
        </div>

        <div className="sidebar-list">
          {state.profiles.map((profile) => {
            const isSelected = selectedProfile?.id === profile.id;
            return (
              <div
                key={profile.id}
                className={`sidebar-item ${isSelected ? 'selected' : ''}`}
                onClick={() => selectProfile(profile.id)}
              >
                <span className="color-dot" style={{ background: profile.color }} />
                <span className="sidebar-item-name truncate">{profile.name}</span>
                <button
                  type="button"
                  className={`toggle ${profile.enabled ? 'on' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleProfile(profile.id);
                  }}
                  aria-label={`Enable ${profile.name}`}
                >
                  <span className="toggle-knob" />
                </button>
              </div>
            );
          })}
        </div>

        <div className="dim" style={{ fontSize: 11, padding: '8px 4px 0', borderTop: '1px solid var(--border)' }}>
          {state.globalEnabled
            ? `${compiled.stats.totalRules} / ${compiled.stats.maxDynamicRules} rules active`
            : 'Paused'}
        </div>
      </aside>

      <div className="options-main">
        <div className="options-topbar">
          <div className="field-row" style={{ gap: 8 }}>
            {selectedProfile ? (
              <>
                <span className="color-dot" style={{ background: selectedProfile.color }} />
                <strong style={{ fontSize: 14 }}>{selectedProfile.name}</strong>
              </>
            ) : (
              <strong>No profile selected</strong>
            )}
          </div>

          <div className="field-row" style={{ gap: 8 }}>
            {copyFeedback && <span className="muted" style={{ fontSize: 12 }}>{copyFeedback}</span>}
            {selectedProfile && (
              <>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={() => duplicateProfile(selectedProfile.id)}
                >
                  Duplicate
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-xs"
                  onClick={() => deleteProfile(selectedProfile.id)}
                >
                  Delete
                </button>
              </>
            )}
          </div>
        </div>

        <nav className="tabs">
          <button
            type="button"
            className={`tab-btn ${tab === 'profile' ? 'active' : ''}`}
            onClick={() => setTab('profile')}
          >
            Rules &amp; Scope
          </button>
          <button
            type="button"
            className={`tab-btn ${tab === 'transfer' ? 'active' : ''}`}
            onClick={() => setTab('transfer')}
          >
            Import / Export
          </button>
          <button
            type="button"
            className={`tab-btn ${tab === 'debug' ? 'active' : ''}`}
            onClick={() => setTab('debug')}
          >
            Debug
          </button>
        </nav>

        <div className="options-content">
          <ConflictBanner conflicts={conflicts} />

          {tab === 'profile' && selectedProfile && (
            <>
              <section className="section-block">
                <div className="grid-2">
                  <div className="field-group" style={{ marginBottom: 0 }}>
                    <label className="field-label">Name</label>
                    <input
                      type="text"
                      value={selectedProfile.name}
                      onChange={(e) =>
                        updateProfile(selectedProfile.id, (p) => ({ ...p, name: e.target.value }))
                      }
                    />
                  </div>
                  <div className="field-group" style={{ marginBottom: 0 }}>
                    <label className="field-label">Priority (higher wins conflicts)</label>
                    <input
                      type="number"
                      min={1}
                      max={1000000}
                      value={selectedProfile.priority}
                      onChange={(e) =>
                        updateProfile(selectedProfile.id, (p) => ({
                          ...p,
                          priority: Math.max(1, Number(e.target.value) || 1),
                        }))
                      }
                    />
                  </div>
                </div>
                <div className="field-row" style={{ marginTop: 10, justifyContent: 'space-between' }}>
                  <input
                    type="text"
                    style={{ flex: 1 }}
                    placeholder="Description (optional)"
                    value={selectedProfile.description ?? ''}
                    onChange={(e) =>
                      updateProfile(selectedProfile.id, (p) => ({
                        ...p,
                        description: e.target.value,
                      }))
                    }
                  />
                  <div className="color-swatches">
                    {PROFILE_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        className={`swatch ${selectedProfile.color === hex ? 'active' : ''}`}
                        style={{ background: hex }}
                        onClick={() =>
                          updateProfile(selectedProfile.id, (p) => ({ ...p, color: hex }))
                        }
                        aria-label={`Color ${hex}`}
                      />
                    ))}
                  </div>
                </div>
              </section>

              <section className="section-block">
                <HeaderRowEditor
                  title="Request headers"
                  headers={selectedProfile.requestHeaders}
                  namePlaceholder="X-Environment"
                  valuePlaceholder="staging"
                  onChange={(requestHeaders) =>
                    updateProfile(selectedProfile.id, (p) => ({ ...p, requestHeaders }))
                  }
                />
              </section>

              <section className="section-block">
                <HeaderRowEditor
                  title="Response headers"
                  headers={selectedProfile.responseHeaders}
                  namePlaceholder="Access-Control-Allow-Origin"
                  valuePlaceholder="*"
                  onChange={(responseHeaders) =>
                    updateProfile(selectedProfile.id, (p) => ({ ...p, responseHeaders }))
                  }
                />
              </section>

              <section className="section-block">
                <AuthPresetQuickAdd
                  presets={selectedProfile.authPresets}
                  onChange={(authPresets) =>
                    updateProfile(selectedProfile.id, (p) => ({ ...p, authPresets }))
                  }
                />
              </section>

              <section className="section-block">
                <QueryParamRowEditor
                  params={selectedProfile.queryParams}
                  onChange={(queryParams) =>
                    updateProfile(selectedProfile.id, (p) => ({ ...p, queryParams }))
                  }
                />
              </section>

              <section className="section-block">
                <div className="section-head">
                  <span className="section-title">Domain &amp; URL scope</span>
                  <span className="dim" style={{ fontSize: 11.5 }}>
                    Empty applies to all sites
                  </span>
                </div>

                {domainError && <div className="notice notice-err">{domainError}</div>}

                <div className="grid-2">
                  <div className="field-group">
                    <label className="field-label">Include domains</label>
                    <div className="field-row">
                      <input
                        type="text"
                        className="mono"
                        style={{ flex: 1 }}
                        placeholder="api.example.com"
                        value={includeDomainInput}
                        onChange={(e) => setIncludeDomainInput(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleAddDomain('include')}
                      />
                      <button
                        type="button"
                        className="btn"
                        onClick={() => handleAddDomain('include')}
                      >
                        Add
                      </button>
                    </div>
                    <div className="chip-list">
                      {selectedProfile.scope.includeDomains.map((d) => (
                        <span key={d} className="chip active mono">
                          {d}
                          <button
                            type="button"
                            className="chip-remove"
                            onClick={() => handleRemoveDomain('include', d)}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="field-group">
                    <label className="field-label">Exclude domains</label>
                    <div className="field-row">
                      <input
                        type="text"
                        className="mono"
                        style={{ flex: 1 }}
                        placeholder="static.example.com"
                        value={excludeDomainInput}
                        onChange={(e) => setExcludeDomainInput(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleAddDomain('exclude')}
                      />
                      <button
                        type="button"
                        className="btn"
                        onClick={() => handleAddDomain('exclude')}
                      >
                        Add
                      </button>
                    </div>
                    <div className="chip-list">
                      {selectedProfile.scope.excludeDomains.map((d) => (
                        <span key={d} className="chip mono">
                          {d}
                          <button
                            type="button"
                            className="chip-remove"
                            onClick={() => handleRemoveDomain('exclude', d)}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid-2" style={{ marginTop: 8 }}>
                  <div className="field-group" style={{ marginBottom: 0 }}>
                    <label className="field-label">URL filter (optional)</label>
                    <input
                      type="text"
                      className="mono"
                      placeholder="||api.example.com/v2/*"
                      value={selectedProfile.scope.urlFilter ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateProfile(selectedProfile.id, (p) => ({
                          ...p,
                          scope: {
                            ...p.scope,
                            urlFilter: val || undefined,
                            ...(val ? { regexFilter: undefined } : {}),
                          },
                        }));
                      }}
                    />
                  </div>
                  <div className="field-group" style={{ marginBottom: 0 }}>
                    <label className="field-label">RE2 regex filter (optional)</label>
                    <input
                      type="text"
                      className={`mono ${!regexValidation.valid ? 'invalid' : ''}`}
                      placeholder="^https://api\.example\.com/v[12]/"
                      value={selectedProfile.scope.regexFilter ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateProfile(selectedProfile.id, (p) => ({
                          ...p,
                          scope: {
                            ...p.scope,
                            regexFilter: val || undefined,
                            ...(val ? { urlFilter: undefined } : {}),
                          },
                        }));
                      }}
                    />
                    {!regexValidation.valid && (
                      <div style={{ color: 'var(--danger)', fontSize: 11.5 }}>
                        {regexValidation.error}
                      </div>
                    )}
                  </div>
                </div>

                <div style={{ marginTop: 12 }}>
                  <div className="field-label" style={{ marginBottom: 4 }}>
                    Resource types (none selected = all)
                  </div>
                  <div className="chip-list">
                    {RESOURCE_TYPE_OPTIONS.map((opt) => {
                      const active =
                        selectedProfile.scope.resourceTypes?.includes(opt.value) ?? false;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          className={`chip ${active ? 'active' : ''}`}
                          onClick={() => handleToggleResourceType(opt.value)}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>
            </>
          )}

          {tab === 'transfer' && (
            <>
              <section className="section-block">
                <div className="section-head">
                  <span className="section-title">Import from ModHeader or JSON</span>
                </div>
                <p className="muted" style={{ margin: '0 0 10px', fontSize: 12 }}>
                  Paste or select a legacy ModHeader export or a HeaderGuard JSON file.
                </p>

                {importNotice && <div className="notice notice-ok">{importNotice}</div>}
                {importError && <div className="notice notice-err">{importError}</div>}

                <div className="field-group">
                  <input type="file" accept=".json" onChange={handleImportFile} />
                  <textarea
                    rows={6}
                    className="mono"
                    value={importText}
                    onChange={(e) => handleInspectImport(e.target.value)}
                    placeholder='[{"title":"Staging","headers":[{"enabled":true,"name":"X-Env","value":"staging"}]}]'
                  />
                </div>

                {importPreview && (
                  <div className="notice notice-ok">
                    <div>
                      Detected <strong>{importPreview.sourceFormat}</strong>:{' '}
                      {importPreview.stats.profileCount} profile(s),{' '}
                      {importPreview.stats.requestHeaderCount} request header(s),{' '}
                      {importPreview.stats.responseHeaderCount} response header(s).
                    </div>
                    {importPreview.warnings.map((w, i) => (
                      <div key={i} style={{ color: 'var(--warn)', marginTop: 4, fontSize: 11.5 }}>
                        {w}
                      </div>
                    ))}
                    <div className="field-row" style={{ marginTop: 10 }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => handleCommitImport('merge')}
                      >
                        Merge profiles
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => handleCommitImport('replace')}
                      >
                        Replace all
                      </button>
                    </div>
                  </div>
                )}
              </section>

              <section className="section-block">
                <div className="grid-2">
                  <div>
                    <div className="section-title" style={{ marginBottom: 4 }}>
                      Encrypted team bundle
                    </div>
                    <p className="muted" style={{ margin: '0 0 10px', fontSize: 12 }}>
                      Passphrase-encrypted AES-GCM bundle for sharing tokens safely across a team.
                    </p>
                    <div className="field-row">
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => setVaultModalMode('export')}
                      >
                        Export encrypted
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => setVaultModalMode('import')}
                      >
                        Decrypt file
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="section-title" style={{ marginBottom: 4 }}>
                      Redacted JSON
                    </div>
                    <p className="muted" style={{ margin: '0 0 10px', fontSize: 12 }}>
                      Replaces Authorization, Cookie, API keys, and tokens with{' '}
                      <span className="mono">&lt;REDACTED&gt;</span>.
                    </p>
                    <div className="field-row">
                      <button
                        type="button"
                        className="btn"
                        onClick={() =>
                          downloadJson('headerguard-redacted.json', redactedBundle)
                        }
                      >
                        Download JSON
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() =>
                          copyText(JSON.stringify(redactedBundle, null, 2), 'redacted JSON')
                        }
                      >
                        Copy JSON
                      </button>
                    </div>
                  </div>
                </div>
              </section>
            </>
          )}

          {tab === 'debug' && (
            <>
              <section className="section-block">
                <div className="section-head">
                  <span className="section-title">Test URL &amp; cURL export</span>
                </div>
                <div className="field-row" style={{ marginBottom: 10 }}>
                  <select value={curlMethod} onChange={(e) => setCurlMethod(e.target.value)}>
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                    <option value="PUT">PUT</option>
                    <option value="PATCH">PATCH</option>
                    <option value="DELETE">DELETE</option>
                  </select>
                  <input
                    type="url"
                    className="mono"
                    style={{ flex: 1 }}
                    value={curlUrl}
                    onChange={(e) => setCurlUrl(e.target.value)}
                    placeholder="https://httpbin.org/headers"
                  />
                </div>

                {curlOutput.error ? (
                  <div className="notice notice-err">{curlOutput.error}</div>
                ) : (
                  <>
                    <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
                      Matching profiles:{' '}
                      {curlOutput.curl?.resolved.matchedProfileNames.length
                        ? curlOutput.curl.resolved.matchedProfileNames.join(', ')
                        : 'None'}
                    </div>
                    <div className="section-head">
                      <span className="field-label">cURL</span>
                      <button
                        type="button"
                        className="btn-link"
                        onClick={() => copyText(curlOutput.curl?.command ?? '', 'cURL')}
                      >
                        Copy
                      </button>
                    </div>
                    <pre className="code-block" style={{ marginBottom: 12 }}>
                      {curlOutput.curl?.command}
                    </pre>
                    <div className="section-head">
                      <span className="field-label">fetch()</span>
                      <button
                        type="button"
                        className="btn-link"
                        onClick={() => copyText(curlOutput.fetchSnippet ?? '', 'fetch()')}
                      >
                        Copy
                      </button>
                    </div>
                    <pre className="code-block">{curlOutput.fetchSnippet}</pre>
                  </>
                )}
              </section>

              <section className="section-block">
                <div className="section-head">
                  <span className="section-title">
                    Compiled declarativeNetRequest rules ({compiled.stats.totalRules})
                  </span>
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => copyText(JSON.stringify(compiled.rules, null, 2), 'rules JSON')}
                  >
                    Copy JSON
                  </button>
                </div>

                {compiled.diagnostics.map((d, idx) => (
                  <div
                    key={idx}
                    className={`notice ${d.severity === 'error' ? 'notice-err' : 'notice-warn'}`}
                  >
                    {d.profileName ? `${d.profileName}: ` : ''}
                    {d.message}
                  </div>
                ))}

                <pre className="code-block">{JSON.stringify(compiled.rules, null, 2)}</pre>
              </section>
            </>
          )}
        </div>
      </div>

      {vaultModalMode && (
        <VaultModal
          mode={vaultModalMode}
          profiles={state.profiles}
          onClose={() => setVaultModalMode(null)}
          onImported={(profiles, mode) => {
            importProfiles(profiles, mode);
          }}
        />
      )}
    </div>
  );
};
