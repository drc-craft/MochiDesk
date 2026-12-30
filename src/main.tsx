import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { WINDOW, windowLabel } from './services/windows';
import './index.css';

const label = windowLabel();
const CurrentWindow = (label === 'menu' || label.startsWith('menu-pet-')) ? lazy(() => import('./windows/MenuWindow'))
  : label === WINDOW.hub
  ? lazy(() => import('./windows/HubWindow'))
  : label === WINDOW.snipper
    ? lazy(() => import('./windows/SnipperWindow'))
    : lazy(() => import('./windows/PetStageWindow'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={null}>
      <CurrentWindow />
    </Suspense>
  </StrictMode>
);
