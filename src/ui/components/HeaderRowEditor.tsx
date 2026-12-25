import React from 'react';
import { createId } from '../../core/defaults';
import { validateHeaderName, validateHeaderValue } from '../../core/validation';
import type { HeaderOperation, HeaderRule } from '../../types/models';

interface HeaderRowEditorProps {
  title: string;
  headers: HeaderRule[];
  onChange: (next: HeaderRule[]) => void;
  compact?: boolean;
  hideTitle?: boolean;
  namePlaceholder?: string;
  valuePlaceholder?: string;
}

export const HeaderRowEditor: React.FC<HeaderRowEditorProps> = ({
  title,
  headers,
  onChange,
  compact = false,
  hideTitle = false,
  namePlaceholder = 'Header-Name',
  valuePlaceholder = 'Value',
}) => {
  const addRow = () => {
    onChange([
      ...headers,
      {
        id: createId('hdr'),
        enabled: true,
        operation: 'set',
        name: '',
        value: '',
      },
    ]);
  };

  const updateRow = (id: string, patch: Partial<HeaderRule>) => {
    onChange(headers.map((h) => (h.id === id ? { ...h, ...patch } : h)));
  };

  const removeRow = (id: string) => {
    onChange(headers.filter((h) => h.id !== id));
  };

  return (
    <div>
      {!hideTitle && (
        <div className="section-head">
          <span className="section-title">{title}</span>
          <button type="button" className="btn btn-xs" onClick={addRow}>
            + Add
          </button>
        </div>
      )}

      {headers.length === 0 ? (
        <div className="dim" style={{ fontSize: 12, padding: '6px 0' }}>
          No headers configured.
        </div>
      ) : (
        headers.map((hdr) => {
          const isBlankDraft =
            hdr.name.trim() === '' && (hdr.operation === 'remove' || hdr.value.trim() === '');
          const nameCheck = isBlankDraft ? { valid: true } : validateHeaderName(hdr.name);
          const valCheck =
            isBlankDraft || hdr.operation === 'remove'
              ? { valid: true }
              : validateHeaderValue(hdr.value);

          return (
            <div key={hdr.id} className={`rule-row ${compact ? 'compact' : ''}`}>
              <input
                type="checkbox"
                checked={hdr.enabled}
                onChange={(e) => updateRow(hdr.id, { enabled: e.target.checked })}
                aria-label={`Enable ${hdr.name || 'header'}`}
              />
              <select
                value={hdr.operation}
                onChange={(e) =>
                  updateRow(hdr.id, { operation: e.target.value as HeaderOperation })
                }
                aria-label="Header operation"
              >
                <option value="set">set</option>
                <option value="append">append</option>
                <option value="remove">remove</option>
              </select>
              <input
                type="text"
                className={`mono ${!nameCheck.valid ? 'invalid' : ''}`}
                placeholder={namePlaceholder}
                value={hdr.name}
                onChange={(e) => updateRow(hdr.id, { name: e.target.value })}
              />
              <input
                type="text"
                className={`mono ${!valCheck.valid ? 'invalid' : ''}`}
                placeholder={hdr.operation === 'remove' ? '(removed)' : valuePlaceholder}
                disabled={hdr.operation === 'remove'}
                value={hdr.operation === 'remove' ? '' : hdr.value}
                onChange={(e) => updateRow(hdr.id, { value: e.target.value })}
              />
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => removeRow(hdr.id)}
                aria-label="Delete header rule"
              >
                ×
              </button>

              {!compact && hdr.comment && (
                <input
                  type="text"
                  className="rule-comment-row"
                  placeholder="Note (optional)"
                  value={hdr.comment}
                  onChange={(e) => updateRow(hdr.id, { comment: e.target.value })}
                />
              )}

              {(!nameCheck.valid || !valCheck.valid) && (
                <div className="rule-row-error">{nameCheck.error || valCheck.error}</div>
              )}
            </div>
          );
        })
      )}

      {hideTitle && (
        <div style={{ marginTop: 6 }}>
          <button type="button" className="btn-link" onClick={addRow}>
            + Add header
          </button>
        </div>
      )}
    </div>
  );
};
