import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './css/app.css';

// Service worker: é ele que recebe as notificações push com o app fechado.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Sem service worker o chat segue normal, só sem push.
    });
  });
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
