/**
 * PWA Module — Service Worker registration, beforeinstallprompt capture,
 * standalone detection, and iOS Safari guided install support.
 */

import { emit, pushToast, store } from './state.js';

export const pwaState = {
  deferredPrompt: null,
  isInstalled: false,
  isIOS: false,
};

export function initPWA() {
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  pwaState.isInstalled = isStandalone;
  pwaState.isIOS = /iphone|ipad|ipod/i.test(window.navigator.userAgent);

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    pwaState.deferredPrompt = e;
    emit('pwa');
  });

  window.addEventListener('appinstalled', () => {
    pwaState.isInstalled = true;
    pwaState.deferredPrompt = null;
    pushToast('The Lab installed on this device.', 'success');
    emit('pwa');
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./service-worker.js').catch((err) => {
        console.warn('Service worker registration skipped:', err.message);
      });
    });
  }
}

export async function triggerInstall() {
  if (pwaState.isInstalled) return;
  if (pwaState.deferredPrompt) {
    await pwaState.deferredPrompt.prompt();
    const { outcome } = await pwaState.deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      pwaState.isInstalled = true;
      pwaState.deferredPrompt = null;
    }
    emit('pwa');
    return;
  }
  if (pwaState.isIOS) {
    store.iosInstallModal = true;
    emit('modal');
  }
}

export function canShowInstallButton() {
  if (pwaState.isInstalled) return false;
  return Boolean(pwaState.deferredPrompt || pwaState.isIOS);
}
