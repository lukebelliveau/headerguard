import React from 'react';
import { createId } from '../../core/defaults';
import { validateQueryParamKey, validateQueryParamValue } from '../../core/validation';
import type { QueryParamOperation, QueryParamRule } from '../../types/models';

interface QueryParamRowEditorProps {
  params: QueryParamRule[];
  onChange: (next: QueryParamRule[]) => void;
  compact?: boolean;
  hideTitle?: boolean;
}

export const QueryParamRowEditor: React.FC<QueryParamRowEditorProps> = ({
  params,
  onChange,
  compact = false,
  hideTitle = false,
}) => {
  const addRow = () => {
    onChange([
      ...params,
      {
        id: createId('qp'),
        enabled: true,
        operation: 'set',
        key: '',
        value: '',
      },
    ]);
  };

  const updateRow = (id: string, patch: Partial<QueryParamRule>) => {
    onChange(params.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  };

  const removeRow = (id: string) => {
    onChange(params.filter((q) => q.id !== id));
  };

  return (
    <div>
      {!hideTitle && (
        <div className="section-head">
          <span className="section-title">Query parameters</span>
          <button type="button" className="btn btn-xs" onClick={addRow}>
            + Add
          </button>
        </div>
      )}

      {params.length === 0 ? (
        <div className="dim" style={{ fontSize: 12, padding: '6px 0' }}>
          No query parameter overrides.
        </div>
      ) : (
        params.map((qp) => {
          const isBlankDraft =
            qp.key.trim() === '' && (qp.operation === 'remove' || qp.value.trim() === '');
          const keyCheck = isBlankDraft ? { valid: true } : validateQueryParamKey(qp.key);
          const valCheck =
            isBlankDraft || qp.operation === 'remove'
              ? { valid: true }
              : validateQueryParamValue(qp.value);

          return (
            <div key={qp.id} className={`rule-row ${compact ? 'compact' : ''}`}>
              <input
                type="checkbox"
                checked={qp.enabled}
                onChange={(e) => updateRow(qp.id, { enabled: e.target.checked })}
                aria-label={`Enable query param ${qp.key || 'param'}`}
              />
              <select
                value={qp.operation}
                onChange={(e) =>
                  updateRow(qp.id, { operation: e.target.value as QueryParamOperation })
                }
                aria-label="Query param operation"
              >
                <option value="set">set</option>
                <option value="remove">remove</option>
              </select>
              <input
                type="text"
                className={`mono ${!keyCheck.valid ? 'invalid' : ''}`}
                placeholder="key"
                value={qp.key}
                onChange={(e) => updateRow(qp.id, { key: e.target.value })}
              />
              <input
                type="text"
                className={`mono ${!valCheck.valid ? 'invalid' : ''}`}
                placeholder={qp.operation === 'remove' ? '(removed)' : 'value'}
                disabled={qp.operation === 'remove'}
                value={qp.operation === 'remove' ? '' : qp.value}
                onChange={(e) => updateRow(qp.id, { value: e.target.value })}
              />
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => removeRow(qp.id)}
                aria-label="Delete query param"
              >
                ×
              </button>
              {(!keyCheck.valid || !valCheck.valid) && (
                <div className="rule-row-error">{keyCheck.error || valCheck.error}</div>
              )}
            </div>
          );
        })
      )}

      {hideTitle && (
        <div style={{ marginTop: 6 }}>
          <button type="button" className="btn-link" onClick={addRow}>
            + Add parameter
          </button>
        </div>
      )}
    </div>
  );
};
