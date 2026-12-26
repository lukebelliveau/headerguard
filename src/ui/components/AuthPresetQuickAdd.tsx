import React, { useState } from 'react';
import { createId } from '../../core/defaults';
import { materializeAuthPreset } from '../../core/authPresets';
import type { AuthPreset, AuthPresetType } from '../../types/models';
import { t } from '../i18n';

interface AuthPresetQuickAddProps {
  presets: AuthPreset[];
  onChange: (next: AuthPreset[]) => void;
  compact?: boolean;
}

export const AuthPresetQuickAdd: React.FC<AuthPresetQuickAddProps> = ({
  presets,
  onChange,
  compact = false,
}) => {
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});

  const addPreset = (type: AuthPresetType) => {
    const preset: AuthPreset =
      type === 'bearer'
        ? {
            id: createId('auth'),
            enabled: true,
            type: 'bearer',
            label: 'Bearer',
            token: '',
          }
        : type === 'basic'
          ? {
              id: createId('auth'),
              enabled: true,
              type: 'basic',
              label: 'Basic Auth',
              username: '',
              password: '',
            }
          : {
              id: createId('auth'),
              enabled: true,
              type: 'apiKey',
              label: 'API Key',
              headerName: 'X-API-Key',
              apiKey: '',
            };
    onChange([...presets, preset]);
  };

  const updatePreset = (id: string, patch: Partial<AuthPreset>) => {
    onChange(presets.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const removePreset = (id: string) => {
    onChange(presets.filter((p) => p.id !== id));
  };

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div>
      {!compact && (
        <div className="section-head">
          <span className="section-title">{t('authTitle')}</span>
          <div className="auth-quick-bar">
            <button type="button" className="btn btn-xs" onClick={() => addPreset('bearer')}>
              + {t('authAddBearer')}
            </button>
            <button type="button" className="btn btn-xs" onClick={() => addPreset('basic')}>
              + {t('authAddBasic')}
            </button>
            <button type="button" className="btn btn-xs" onClick={() => addPreset('apiKey')}>
              + {t('authAddApiKey')}
            </button>
          </div>
        </div>
      )}

      {presets.length === 0 ? (
        <div className="dim" style={{ fontSize: 12, padding: '6px 0' }}>
          {t('authEmpty')}
        </div>
      ) : (
        presets.map((preset) => {
          const revealed = Boolean(revealedIds[preset.id]);
          const mat = materializeAuthPreset(preset);

          return (
            <div key={preset.id} className="auth-row">
              <div className="auth-row-head">
                <label className="field-row" style={{ gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={preset.enabled}
                    onChange={(e) => updatePreset(preset.id, { enabled: e.target.checked })}
                  />
                  <span className="auth-kind">
                    {preset.type === 'bearer'
                      ? t('authKindBearer')
                      : preset.type === 'basic'
                        ? t('authKindBasic')
                        : t('authKindApiKey')}
                  </span>
                </label>
                <div className="field-row" style={{ gap: 4 }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => toggleReveal(preset.id)}
                  >
                    {revealed ? t('commonHide') : t('commonShow')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => removePreset(preset.id)}
                    aria-label={t('authRemoveAria')}
                  >
                    ×
                  </button>
                </div>
              </div>

              {preset.type === 'bearer' && (
                <input
                  type={revealed ? 'text' : 'password'}
                  className="mono"
                  placeholder={t('authTokenPlaceholder')}
                  value={preset.token ?? ''}
                  onChange={(e) => updatePreset(preset.id, { token: e.target.value })}
                />
              )}

              {preset.type === 'basic' && (
                <div className="auth-grid">
                  <input
                    type="text"
                    className="mono"
                    placeholder={t('authUsernamePlaceholder')}
                    value={preset.username ?? ''}
                    onChange={(e) => updatePreset(preset.id, { username: e.target.value })}
                  />
                  <input
                    type={revealed ? 'text' : 'password'}
                    className="mono"
                    placeholder={t('authPasswordPlaceholder')}
                    value={preset.password ?? ''}
                    onChange={(e) => updatePreset(preset.id, { password: e.target.value })}
                  />
                </div>
              )}

              {preset.type === 'apiKey' && (
                <div className="auth-grid">
                  <input
                    type="text"
                    className="mono"
                    placeholder="X-API-Key"
                    value={preset.headerName ?? ''}
                    onChange={(e) => updatePreset(preset.id, { headerName: e.target.value })}
                  />
                  <input
                    type={revealed ? 'text' : 'password'}
                    className="mono"
                    placeholder={t('authKeyValuePlaceholder')}
                    value={preset.apiKey ?? ''}
                    onChange={(e) => updatePreset(preset.id, { apiKey: e.target.value })}
                  />
                </div>
              )}

              {!compact && preset.enabled && mat.header && (
                <div className="dim mono truncate" style={{ fontSize: 11 }}>
                  {mat.header.name}: {revealed ? mat.header.value : '••••••••••••'}
                </div>
              )}
              {preset.enabled && mat.error && (
                <div style={{ fontSize: 11, color: 'var(--warn)' }}>{mat.error}</div>
              )}
            </div>
          );
        })
      )}

      {compact && (
        <div className="auth-quick-bar" style={{ marginTop: 8 }}>
          <button type="button" className="btn-link" onClick={() => addPreset('bearer')}>
            + {t('authAddBearer')}
          </button>
          <span className="dim">·</span>
          <button type="button" className="btn-link" onClick={() => addPreset('basic')}>
            + {t('authAddBasic')}
          </button>
          <span className="dim">·</span>
          <button type="button" className="btn-link" onClick={() => addPreset('apiKey')}>
            + {t('authAddApiKey')}
          </button>
        </div>
      )}
    </div>
  );
};
