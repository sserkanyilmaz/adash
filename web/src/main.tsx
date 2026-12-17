import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import './widgets/v2.css';
import { App } from './App';
import { installMobileViewport } from './components/mobileViewport';

installMobileViewport();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
