import React, { useEffect, useRef, useState } from 'react';
import { PhoneCall, Share2, Shield, Stethoscope, X, Check } from 'lucide-react';
import type { NearbyInfrastructurePoint } from '../domain/commuterRouting';
import type { LatLng } from '../domain/types';
import { copyTextWithFallback } from '../lib/clipboard';
import { t, type Lang } from '../i18n/translations';

interface EmergencyModalProps {
  open: boolean;
  onClose: () => void;
  lang: Lang;
  currentPos: LatLng;
  emergencyContactName: string;
  emergencyContactPhone: string;
  nearbyHelp: Array<NearbyInfrastructurePoint & { distanceMetres: string }>;
}

function formatDist(metres: string): string {
  const n = Number(metres);
  return n >= 1000 ? `${(n / 1000).toFixed(2)} km` : `${Math.round(n)} m`;
}

export const EmergencyModal: React.FC<EmergencyModalProps> = ({
  open,
  onClose,
  lang,
  currentPos,
  emergencyContactName,
  emergencyContactPhone,
  nearbyHelp,
}) => {
  const [sharedMsg, setSharedMsg] = useState(false);
  const shareTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const nearestPolice = nearbyHelp.filter((p) => p.category === 'police').slice(0, 2);
  const nearestHospitals = nearbyHelp.filter((p) => p.category === 'hospital').slice(0, 2);

  const cleanPersonalDial = emergencyContactPhone.replace(/[^+\d]/g, '');

  const markShared = () => {
    setSharedMsg(true);
    if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
    shareTimerRef.current = window.setTimeout(() => setSharedMsg(false), 3000);
  };

  const handleShareLocation = async () => {
    const osmLink = `https://www.openstreetmap.org/?mlat=${currentPos.lat.toFixed(6)}&mlon=${currentPos.lng.toFixed(6)}#map=17/${currentPos.lat.toFixed(6)}/${currentPos.lng.toFixed(6)}`;
    const text = `Emergency location share via Nightmaps Chennai: ${osmLink} (${currentPos.lat.toFixed(5)}, ${currentPos.lng.toFixed(5)})`;

    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({ title: 'Live Location — Nightmaps Emergency', text, url: osmLink });
        markShared();
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    const ok = await copyTextWithFallback(text);
    if (ok) markShared();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t(lang, 'sosTitle')}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[780] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-[26px] sm:rounded-[24px] bg-white dark:bg-[#282A2D] gmap-shadow-lg divide-y divide-[#E3E8EC] dark:divide-[#3C4043]">
        {/* Header */}
        <div className="px-5 py-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold text-[#D93025] dark:text-[#F28B82]">
              {t(lang, 'sosTitle')}
            </h2>
            <p className="mt-0.5 text-[12px] text-[#5E6368] dark:text-[#9AA0A6] leading-relaxed">
              {t(lang, 'sosSubtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t(lang, 'close')}
            className="h-9 w-9 rounded-full bg-[#F2F5F7] dark:bg-[#303134] hover:bg-[#E3E8EC] dark:hover:bg-[#3C4043] flex items-center justify-center text-[#5E6368] dark:text-[#9AA0A6] shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Immediate One-Tap Emergency Helplines */}
        <div className="px-5 py-4 space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <a
              href="tel:112"
              className="h-11 rounded-full bg-[#D93025] hover:bg-[#C5221F] text-white font-medium text-[13px] px-4 flex items-center justify-center gap-2 transition-colors"
            >
              <PhoneCall className="w-4 h-4" aria-hidden="true" />
              {t(lang, 'call112')}
            </a>
            <a
              href="tel:181"
              className="h-11 rounded-full bg-[#B31412] hover:bg-[#9E1110] text-white font-medium text-[13px] px-4 flex items-center justify-center gap-2 transition-colors"
            >
              <PhoneCall className="w-4 h-4" aria-hidden="true" />
              {t(lang, 'call181')}
            </a>
            <a
              href="tel:108"
              className="h-10 rounded-full border border-[#DDE5E8] dark:border-[#3C4043] hover:bg-[#F2F5F7] dark:hover:bg-[#303134] text-[#1F1F1F] dark:text-[#E8EAED] font-medium text-[12px] px-4 flex items-center justify-center gap-2 transition-colors"
            >
              <PhoneCall className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0]" aria-hidden="true" />
              {t(lang, 'call108')}
            </a>
            <button
              type="button"
              onClick={() => void handleShareLocation()}
              className="h-10 rounded-full bg-[#007B83] hover:bg-[#00636A] text-white font-medium text-[12px] px-4 flex items-center justify-center gap-2 transition-colors"
            >
              {sharedMsg ? <Check className="w-3.5 h-3.5" /> : <Share2 className="w-3.5 h-3.5" />}
              {sharedMsg ? t(lang, 'shareGpsCopied') : t(lang, 'shareGpsNow')}
            </button>
          </div>

          {cleanPersonalDial && (
            <a
              href={`tel:${cleanPersonalDial}`}
              className="w-full rounded-xl bg-[#EEF4FA] dark:bg-[#24323F] px-4 py-3 flex items-center justify-between gap-3 hover:opacity-90 transition-opacity"
            >
              <div>
                <div className="text-[11px] font-semibold text-[#004F54] dark:text-[#8CE0E5]">
                  {t(lang, 'callPersonalContact')}
                </div>
                <div className="text-[13px] font-medium text-[#1F1F1F] dark:text-[#E8EAED]">
                  {emergencyContactName || 'Emergency Contact'} · {emergencyContactPhone}
                </div>
              </div>
              <PhoneCall className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0] shrink-0" />
            </a>
          )}
        </div>

        {/* Nearest Verified Police Stations & 24/7 Hospitals */}
        <div className="px-5 py-4 space-y-2">
          <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[#5E6368] dark:text-[#9AA0A6]">
            {t(lang, 'nearestHelpTitle')}
          </h3>
          <div className="divide-y divide-[#E3E8EC] dark:divide-[#3C4043]">
            {[...nearestPolice, ...nearestHospitals].map((item) => (
              <div key={item.id} className="py-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#1F1F1F] dark:text-[#E8EAED]">
                    {item.category === 'police' ? (
                      <Shield className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0] shrink-0" />
                    ) : (
                      <Stethoscope className="w-3.5 h-3.5 text-[#D93025] shrink-0" />
                    )}
                    <span className="truncate">
                      {lang === 'ta' && item.tamilName ? item.tamilName : item.name}
                    </span>
                  </div>
                  <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6] mt-0.5">{item.address}</p>
                  <p className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6] mt-0.5 tabular-nums">
                    {formatDist(item.distanceMetres)} away · {item.openHours} · {item.provenance.source}
                  </p>
                </div>
                {item.phone && (
                  <a
                    href={`tel:${item.phone.replace(/[^+\d]/g, '')}`}
                    className="shrink-0 h-8 px-3 rounded-full bg-[#D3F0F4] hover:bg-[#C2E8EE] dark:bg-[#1E3B3F] dark:hover:bg-[#264C51] text-[#004F54] dark:text-[#8CE0E5] text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors"
                  >
                    <PhoneCall className="w-3 h-3" />
                    Call
                  </a>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
