import React from 'react';
import { createRoot } from 'react-dom/client';
import '../ui/styles.css';
import { getUiLanguage, t } from '../ui/i18n';
import { OptionsApp } from './OptionsApp';

document.documentElement.lang = getUiLanguage();
document.title = t('optionsTitle');

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <OptionsApp />
    </React.StrictMode>
  );
}
