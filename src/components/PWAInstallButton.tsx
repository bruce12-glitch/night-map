import React, { useEffect, useState } from 'react';
import { Download, Share, WifiOff } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { t, type Lang } from '../i18n/translations';

export const PWAInstallButton: React.FC<{ lang: Lang }> = ({ lang }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    if (!showIOSGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowIOSGuide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showIOSGuide]);

  if (isInstalled) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#007B83] dark:text-[#56C8D0]">
        Installed as standalone app
      </span>
    );
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center justify-center gap-2 rounded-full bg-[#007B83] hover:bg-[#00636A] text-white font-semibold text-sm px-4 py-2.5 transition-colors shadow-sm"
      >
        <Download className="w-4 h-4" aria-hidden="true" />
        {t(lang, 'installApp')}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center justify-center gap-2 rounded-full border border-[#DDE5E8] dark:border-[#3C4043] bg-white dark:bg-[#282A2D] px-4 py-2.5 text-sm font-semibold text-[#1F1F1F] dark:text-[#E8EAED] hover:bg-[#F2F5F7] dark:hover:bg-[#303134] transition-colors"
        >
          <Share className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0]" aria-hidden="true" />
          Install on iPhone / iPad
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Install Nightmaps on iOS"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowIOSGuide(false);
            }}
            className="fixed inset-0 z-[570] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          >
            <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#282A2D] border border-[#E3E8EC] dark:border-[#3C4043] p-6 shadow-2xl space-y-4">
              <h3 className="text-lg font-bold text-[#1F1F1F] dark:text-[#E8EAED]">
                Install Nightmaps on iOS
              </h3>
              <ol className="space-y-2 text-sm text-[#5E6368] dark:text-[#9AA0A6] list-decimal pl-5">
                <li>
                  Tap the <strong className="text-[#1F1F1F] dark:text-[#E8EAED]">Share</strong> button in the Safari toolbar.
                </li>
                <li>
                  Scroll down and tap <strong className="text-[#1F1F1F] dark:text-[#E8EAED]">Add to Home Screen</strong>.
                </li>
                <li>
                  Open Nightmaps from your home screen for offline route access.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full rounded-full bg-[#007B83] hover:bg-[#00636A] text-white font-semibold py-2.5 text-sm"
              >
                {t(lang, 'close')}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <p className="text-xs text-[#5E6368] dark:text-[#9AA0A6]">
      Open your browser menu and choose &ldquo;Install app&rdquo; or &ldquo;Add to Home screen&rdquo; to enable offline launch.
    </p>
  );
};

export const OfflineIndicator: React.FC<{ lang: Lang }> = ({ lang }) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed top-3 left-1/2 -translate-x-1/2 z-[565] flex items-center gap-2 rounded-full bg-[#007B83] text-white px-4 py-1.5 text-xs font-bold shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
      <span>{t(lang, 'offlineOffline')}</span>
    </div>
  );
};
