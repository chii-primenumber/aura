import React, { Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { installTauriBridge } from './bridge/tauriBridge';
import './styles.css';

const DesktopWorkspace = React.lazy(() =>
  import('./Workspace').then((m) => ({ default: m.DesktopWorkspace }))
);
const OverlayApp = React.lazy(() =>
  import('./OverlayApp').then((m) => ({ default: m.OverlayApp }))
);
const MailWindowApp = React.lazy(() =>
  import('./MailWindowApp').then((m) => ({ default: m.MailWindowApp }))
);

installTauriBridge();

function detectWindowRole(): 'overlay' | 'mail' | 'main' {
  try {
    const label = getCurrentWebviewWindow().label;
    if (label === 'overlay') return 'overlay';
    if (label === 'mail') return 'mail';
  } catch {
    // Non-Tauri browser preview fallback
  }
  const param = new URLSearchParams(window.location.search).get('window');
  if (param === 'overlay') return 'overlay';
  if (param === 'mail') return 'mail';
  return 'main';
}

const windowRole = detectWindowRole();

ReactDOM.createRoot(document.getElementById('root')!, windowRole === 'overlay' ? {
  // If React unmounts a broken overlay, release native input and restore its source.
  onUncaughtError(error) {
    console.error(error);
    window.aura.setModalActive(false);
    void invoke('overlay_dispatch', { action: { type: 'close-all' } }).catch(console.error);
  },
} : undefined).render(
  <React.StrictMode>
    <Suspense fallback={null}>
      {windowRole === 'overlay' ? (
        <OverlayApp />
      ) : windowRole === 'mail' ? (
        <MailWindowApp />
      ) : (
        <DesktopWorkspace />
      )}
    </Suspense>
  </React.StrictMode>
);
