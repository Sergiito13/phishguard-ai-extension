import React from 'react';
import ReactDOM from 'react-dom/client';

import './styles/fonts.css';

// Initialize translations before rendering React.
import '../../i18n';

import App from './App';
import './styles/tokens.css';
import './style.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
