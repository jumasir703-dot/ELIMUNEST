import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {InstallPrompt} from './components/InstallPrompt';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <InstallPrompt />
  </>
);

// Register the service worker in production builds only (keeps Vite dev/HMR clean).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('Service worker registration failed:', err);
    });
  });
}
