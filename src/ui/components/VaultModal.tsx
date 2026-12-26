import React, { useState } from 'react';
import { decryptVault, encryptVault } from '../../core/cryptoVault';
import { createId } from '../../core/defaults';
import type { Profile } from '../../types/models';
import { t } from '../i18n';

interface VaultModalProps {
  mode: 'export' | 'import';
  profiles: Profile[];
  onClose: () => void;
  onImported: (profiles: Profile[], importMode: 'merge' | 'replace') => void;
}

function downloadJsonFile(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const VaultModal: React.FC<VaultModalProps> = ({
  mode,
  profiles,
  onClose,
  onImported,
}) => {
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [note, setNote] = useState('');
  const [vaultText, setVaultText] = useState('');
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleExport = async () => {
    setError(null);
    setSuccess(null);
    if (passphrase.length < 8) {
      setError(t('vaultPassphraseMin'));
      return;
    }
    if (passphrase !== confirmPassphrase) {
      setError(t('vaultPassphraseMismatch'));
      return;
    }

    setBusy(true);
    try {
      const envelope = await encryptVault(profiles, passphrase, {
        note: note.trim() || undefined,
      });
      const stamp = new Date().toISOString().slice(0, 10);
      downloadJsonFile(`headerguard-${stamp}.enc.json`, envelope);
      setSuccess(t('vaultSavedExport', [String(profiles.length)]));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setVaultText(String(reader.result ?? ''));
      setError(null);
    };
    reader.readAsText(file);
  };

  const handleImport = async () => {
    setError(null);
    setSuccess(null);
    if (!vaultText.trim()) {
      setError(t('vaultSelectFile'));
      return;
    }
    if (!passphrase) {
      setError(t('vaultEnterPassphrase'));
      return;
    }

    setBusy(true);
    try {
      const decrypted = await decryptVault(vaultText, passphrase);
      const stamped = decrypted.profiles.map((p) => ({
        ...p,
        id: importMode === 'merge' ? createId('prof') : p.id,
        enabled: false,
      }));
      onImported(stamped, importMode);
      setSuccess(
        decrypted.note
          ? t('vaultImportedWithNote', [String(stamped.length), decrypted.note])
          : t('vaultImported', [String(stamped.length)])
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-panel">
        <div className="section-head" style={{ marginBottom: 12 }}>
          <strong style={{ fontSize: 14 }}>
            {mode === 'export' ? t('vaultEncryptedExport') : t('vaultDecryptImport')}
          </strong>
          <button type="button" className="btn btn-ghost btn-xs" onClick={onClose}>
            ×
          </button>
        </div>

        {error && <div className="notice notice-err">{error}</div>}
        {success && <div className="notice notice-ok">{success}</div>}

        {mode === 'export' ? (
          <div>
            <div className="field-group">
              <label className="field-label">{t('vaultPassphraseLabel')}</label>
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                autoFocus
              />
            </div>
            <div className="field-group">
              <label className="field-label">{t('vaultConfirmPassphrase')}</label>
              <input
                type="password"
                value={confirmPassphrase}
                onChange={(e) => setConfirmPassphrase(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label className="field-label">{t('commonNoteOptional')}</label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t('vaultNotePlaceholder')}
              />
            </div>
            <div className="field-row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
              <button type="button" className="btn" onClick={onClose}>
                {t('commonClose')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleExport}
                disabled={busy}
              >
                {busy ? t('vaultEncrypting') : t('vaultDownloadEncJson')}
              </button>
            </div>
          </div>
        ) : (
          <div>
            <div className="field-group">
              <label className="field-label">{t('vaultFileOrJson')}</label>
              <input type="file" accept=".json,.enc.json" onChange={handleFileUpload} />
              <textarea
                rows={5}
                className="mono"
                value={vaultText}
                onChange={(e) => setVaultText(e.target.value)}
                placeholder='{"format":"headerguard-vault",...}'
              />
            </div>
            <div className="field-group">
              <label className="field-label">{t('vaultPassphrase')}</label>
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
              />
            </div>
            <div className="field-group">
              <div className="field-row" style={{ gap: 14 }}>
                <label className="field-row" style={{ gap: 5 }}>
                  <input
                    type="radio"
                    name="vaultImportMode"
                    checked={importMode === 'merge'}
                    onChange={() => setImportMode('merge')}
                  />
                  {t('commonMerge')}
                </label>
                <label className="field-row" style={{ gap: 5 }}>
                  <input
                    type="radio"
                    name="vaultImportMode"
                    checked={importMode === 'replace'}
                    onChange={() => setImportMode('replace')}
                  />
                  {t('commonReplaceAll')}
                </label>
              </div>
            </div>
            <div className="field-row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
              <button type="button" className="btn" onClick={onClose}>
                {t('commonClose')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleImport}
                disabled={busy}
              >
                {busy ? t('vaultDecrypting') : t('vaultImport')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
