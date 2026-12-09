import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {InstallPrompt} from './components/InstallPrompt.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <InstallPrompt />
  </>,
);
