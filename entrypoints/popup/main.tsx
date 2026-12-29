import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/fonts.css';
import { initializeTranslations } from '../../i18n';
import App from './App';
import './styles/tokens.css';
import './style.css';

const root = document.getElementById('root')!;
void initializeTranslations()
  .then(() => {
    ReactDOM.createRoot(root).render(
      <React.StrictMode>
        <App />
      </React.StrictMode>,
    );
  })
  .catch(() => {
    root.setAttribute('role', 'alert');
    root.textContent = 'No se pudo cargar la interfaz. / Could not load the interface.';
  });
