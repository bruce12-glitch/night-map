import React, { useEffect, useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';

export type LegalTab = 'privacy' | 'terms' | 'disclaimer';

interface LegalModalProps {
  open: boolean;
  initialTab?: LegalTab;
  onClose: () => void;
}

export const LegalModal: React.FC<LegalModalProps> = ({
  open,
  initialTab = 'disclaimer',
  onClose,
}) => {
  const [tab, setTab] = useState<LegalTab>(initialTab);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[1200] bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="legal-modal-title"
        data-testid="legal-modal"
        className="w-full max-w-lg max-h-[82dvh] rounded-2xl bg-white dark:bg-[#1F2022] border border-[#DDE5E8] dark:border-[#3C4043] shadow-xl flex flex-col overflow-hidden text-[#1F1F1F] dark:text-[#E8EAED]"
      >
        <div className="px-4 py-3 border-b border-[#E3E8EC] dark:border-[#3C4043] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldAlert className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0] shrink-0" />
            <h2 id="legal-modal-title" className="text-[15px] font-semibold truncate">
              Privacy, Terms &amp; Safety Notice
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close legal dialog"
            className="w-8 h-8 rounded-full hover:bg-[#F2F5F7] dark:hover:bg-[#303134] flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 pt-3 flex gap-1.5" role="tablist" aria-label="Legal sections">
          {(
            [
              { id: 'disclaimer', label: 'Safety Disclaimer' },
              { id: 'privacy', label: 'Privacy Policy' },
              { id: 'terms', label: 'Terms' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`h-8 px-3 rounded-full text-xs font-medium border transition-colors ${
                tab === item.id
                  ? 'border-[#007B83] bg-[#D3F0F4] dark:bg-[#007B83]/35 text-[#004F54] dark:text-[#8CE0E5]'
                  : 'border-[#DDE5E8] dark:border-[#3C4043] text-[#5E6368] dark:text-[#9AA0A6]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="px-4 py-4 overflow-y-auto text-[13px] leading-relaxed text-[#3C4043] dark:text-[#D2D5D9] space-y-3">
          {tab === 'disclaimer' && (
            <>
              <p className="font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
                Nightmaps assists navigation — it cannot guarantee street safety.
              </p>
              <p>
                Route comparisons, lighting indicators, step-free notes, and community reports are
                informational aids derived from OpenStreetMap, public transit feeds, and moderated
                submissions. Street lighting, crowd levels, and road closures change rapidly.
              </p>
              <p>
                Always stay alert to your surroundings. In any emergency, dial{' '}
                <strong>112</strong>, Police <strong>100</strong>, or Women Helpline{' '}
                <strong>1091</strong> directly. Do not rely on browser voice detection when a phone
                screen is locked or backgrounded (especially on iOS Safari).
              </p>
              <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6]">
                Transit caveat: CMRL GTFS calendar data from CUMTA ended on 2021-12-31 (structural
                station info only). No live vehicle locations (GTFS-RT) are currently published for
                MTC, CMRL, or Suburban Rail.
              </p>
            </>
          )}

          {tab === 'privacy' && (
            <>
              <p>
                <strong>Location data:</strong> Live GPS coordinates are used in your browser to
                center the map, calculate walking directions, encode offline India Post DIGIPINs, and
                power optional live tracking only while you explicitly start a walk or share a link.
              </p>
              <p>
                <strong>Account &amp; storage:</strong> Saved places and emergency contacts are
                stored privately under your authenticated Firebase account. Time-limited Guardian
                Tracking links (<code>/?track=</code>) contain no phone numbers or email addresses
                and expire automatically.
              </p>
              <p>
                <strong>Third-party services:</strong> Requests may be routed to OpenStreetMap /
                OSRM / Overpass, Google Maps Platform (when configured), and server-side Gemini
                endpoints (for signed-in users when enabled). Automated SMS alerts are sent only to
                the emergency contact you choose during an SOS countdown.
              </p>
            </>
          )}

          {tab === 'terms' && (
            <>
              <p>
                Nightmaps is provided &ldquo;as is&rdquo; for personal, non-commercial pedestrian
                navigation across Chennai. Do not submit false, abusive, or personally identifying
                hazard reports; moderators may verify, resolve, or dismiss submissions at any time.
              </p>
              <p>
                Transit directory data is sourced from Reclaim Chennai / ChennaiGTFS,{' '}
                <code>ungalsoththu/ChennaiGTFS</code> (v0.2.0), and CUMTA under ODbL 1.0 and
                GODL-India. Map tiles and geometry belong to OpenStreetMap contributors and their
                respective providers.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
