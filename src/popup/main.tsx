import React from 'react';
import { createRoot } from 'react-dom/client';
import '../ui/styles.css';
import { getUiLanguage, t } from '../ui/i18n';
import { PopupApp } from './PopupApp';

document.documentElement.lang = getUiLanguage();
document.title = t('popupTitle');

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <PopupApp />
    </React.StrictMode>
  );
}
