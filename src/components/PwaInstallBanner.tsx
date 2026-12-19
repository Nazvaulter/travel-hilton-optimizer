import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

const DISMISS_STORAGE_KEY = 'travel_optimizer_pwa_install_dismissed_v1';

function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const standaloneMedia =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone = Boolean(
    (window.navigator as Navigator & { standalone?: boolean }).standalone,
  );
  return standaloneMedia || iosStandalone;
}

function isIosSafariBrowser(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  const isIosDevice =
    /iPad|iPhone|iPod/.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
  const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  return isIosDevice && isSafari;
}

function readDismissed(): boolean {
  try {
    return sessionStorage.getItem(DISMISS_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function PwaInstallBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => isRunningStandalone());
  const [showIosGuide, setShowIosGuide] = useState<boolean>(
    () => !isRunningStandalone() && isIosSafariBrowser(),
  );
  const [dismissed, setDismissed] = useState<boolean>(() => readDismissed());
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
      setShowIosGuide(false);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setIsInstalled(true);
      setShowIosGuide(false);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem(DISMISS_STORAGE_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    setInstalling(true);
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setIsInstalled(true);
      }
      setDeferredPrompt(null);
    } finally {
      setInstalling(false);
    }
  };

  if (isInstalled || dismissed) return null;
  if (!deferredPrompt && !showIosGuide) return null;

  return (
    <aside
      id="pwa-install-banner"
      className="pwa-banner no-print"
      aria-label="Install Application"
    >
      <div className="pwa-banner-inner">
        {deferredPrompt ? (
          <>
            <div className="pwa-banner-text">
              <span className="pwa-banner-eyebrow">Install App</span>
              <span>
                Add Travel Cost &amp; Hilton Honors Optimizer to your device for offline access and
                a standalone window.
              </span>
            </div>
            <div className="pwa-banner-actions">
              <button
                id="btn-pwa-install"
                type="button"
                className="btn btn-sm btn-primary"
                disabled={installing}
                onClick={() => void handleInstallClick()}
              >
                {installing ? 'Installing...' : 'Install App'}
              </button>
              <button
                id="btn-pwa-dismiss"
                type="button"
                className="btn-link"
                onClick={handleDismiss}
              >
                Dismiss
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="pwa-banner-text">
              <span className="pwa-banner-eyebrow">Install on iPhone / iPad</span>
              <span>
                Tap <strong>Share</strong> in Safari, then choose{' '}
                <strong>Add to Home Screen</strong> for standalone full-screen use.
              </span>
            </div>
            <div className="pwa-banner-actions">
              <button
                id="btn-pwa-dismiss"
                type="button"
                className="btn-link"
                onClick={handleDismiss}
              >
                Dismiss
              </button>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
