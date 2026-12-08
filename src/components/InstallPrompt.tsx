import { useEffect, useState } from 'react';
import { Download, GraduationCap, Share, SquarePlus, X } from 'lucide-react';

// Chrome/Edge/Android fire this event when the app is installable.
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'elimunest:install-dismissed-at';
const DISMISS_DAYS = 7;
const POPUP_DELAY_MS = 4000;

function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iphone|ipad|ipod/i.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

function recentlyDismissed(): boolean {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY) || 0);
    return Date.now() - at < DISMISS_DAYS * 24 * 60 * 60 * 1000;
  } catch {
    return false;
  }
}

function rememberDismiss() {
  try {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
  } catch {
    /* storage blocked — popup will just show again next visit */
  }
}

export function InstallPrompt() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(() => isStandalone());
  const [popupOpen, setPopupOpen] = useState(false);
  const [iosHelp, setIosHelp] = useState(false);
  const ios = isIos();

  useEffect(() => {
    if (installed) return;

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
      setPopupOpen(false);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [installed]);

  // Auto-open the popup a few seconds after it becomes possible to install.
  const canInstall = !installed && (deferred !== null || ios);
  useEffect(() => {
    if (!canInstall || recentlyDismissed()) return;
    const id = window.setTimeout(() => setPopupOpen(true), POPUP_DELAY_MS);
    return () => window.clearTimeout(id);
  }, [canInstall]);

  if (!canInstall) return null;

  const install = async () => {
    if (deferred) {
      await deferred.prompt();
      const { outcome } = await deferred.userChoice;
      setDeferred(null);
      setPopupOpen(false);
      if (outcome === 'dismissed') rememberDismiss();
    } else if (ios) {
      setIosHelp(true);
    }
  };

  const close = () => {
    setPopupOpen(false);
    setIosHelp(false);
    rememberDismiss();
  };

  return (
    <>
      {/* Floating install icon — always available until installed */}
      {!popupOpen && (
        <button
          type="button"
          onClick={() => setPopupOpen(true)}
          aria-label="Install elimuNest app"
          title="Install app"
          className="fixed bottom-5 right-5 z-[60] flex h-12 w-12 items-center justify-center rounded-full bg-blue-600 text-white shadow-lg shadow-blue-600/30 transition hover:scale-105 hover:bg-blue-700 focus:outline-none focus-visible:ring-4 focus-visible:ring-blue-300 print:hidden"
        >
          <Download className="h-5 w-5" />
          <span className="absolute -right-0.5 -top-0.5 h-3 w-3 animate-ping rounded-full bg-emerald-400" />
          <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full bg-emerald-400" />
        </button>
      )}

      {/* Popup card */}
      {popupOpen && (
        <div
          role="dialog"
          aria-labelledby="install-title"
          className="fixed inset-x-4 bottom-4 z-[60] mx-auto max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl sm:inset-x-auto sm:right-5 sm:bottom-5 dark:border-slate-800 dark:bg-slate-900 print:hidden"
        >
          <button
            type="button"
            onClick={close}
            aria-label="Not now"
            className="absolute right-3 top-3 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="flex items-start gap-3 pr-6">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white">
              <GraduationCap className="h-6 w-6" />
            </div>
            <div>
              <h2 id="install-title" className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                Install elimuNest
              </h2>
              <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                Open it straight from your home screen or desktop — faster, full-screen, no browser tabs.
              </p>
            </div>
          </div>

          {iosHelp ? (
            <ol className="mt-4 space-y-2 rounded-xl bg-slate-50 p-3 text-sm text-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
              <li className="flex items-center gap-2">
                <span className="font-semibold">1.</span> Tap
                <Share className="h-4 w-4 text-blue-600" /> <span className="font-medium">Share</span> in Safari
              </li>
              <li className="flex items-center gap-2">
                <span className="font-semibold">2.</span> Choose
                <SquarePlus className="h-4 w-4 text-blue-600" /> <span className="font-medium">Add to Home Screen</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="font-semibold">3.</span> Tap <span className="font-medium">Add</span>
              </li>
            </ol>
          ) : (
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={install}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
              >
                <Download className="h-4 w-4" /> Install app
              </button>
              <button
                type="button"
                onClick={close}
                className="rounded-lg px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Not now
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
