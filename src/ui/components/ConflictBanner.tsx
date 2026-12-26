import React from 'react';
import type { ProfileConflict } from '../../types/models';
import { t } from '../i18n';

interface ConflictBannerProps {
  conflicts: ProfileConflict[];
  compact?: boolean;
}

export const ConflictBanner: React.FC<ConflictBannerProps> = ({ conflicts, compact = false }) => {
  if (conflicts.length === 0) return null;

  const hasError = conflicts.some((c) => c.severity === 'error');
  const shown = compact ? conflicts.slice(0, 2) : conflicts;

  return (
    <div
      className={`conflict-banner ${hasError ? '' : 'warning-only'}`}
      role="alert"
      aria-live="polite"
    >
      <div className="conflict-title">
        {hasError ? t('conflictHeaderTitle') : t('conflictOverlapping')} ({conflicts.length})
      </div>
      {shown.map((conflict) => (
        <div key={conflict.id} className="conflict-item">
          <div>{conflict.message}</div>
          {!compact && <div className="conflict-suggestion">{conflict.suggestion}</div>}
        </div>
      ))}
      {compact && conflicts.length > shown.length && (
        <div className="conflict-suggestion">
          {t('conflictMoreInSettings', [String(conflicts.length - shown.length)])}
        </div>
      )}
    </div>
  );
};
