import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  CheckCircle2,
  CloudRain,
  Flag,
  LocateFixed,
  PhoneCall,
  Shield,
  ShieldCheck,
  Stethoscope,
  Store,
} from 'lucide-react';
import type { NearbyInfrastructurePoint, WeatherAdvisory } from '../domain/commuterRouting';
import {
  filterActiveCommunityReports,
  getReportExpiryInfo,
} from '../domain/routeEnrichment';
import type { LatLng } from '../domain/types';
import {
  listAllReportsForModerator,
  moderateCommunityReport,
  submitCommunityReport,
  type CommunityReportDoc,
  type ReportKind,
  type ReportStatus,
} from '../lib/firestoreService';
import { formatUserFacingError } from '../lib/firebase';
import { t, type Lang } from '../i18n/translations';

interface SafetyViewProps {
  lang: Lang;
  user: User | null;
  isModerator: boolean;
  weather: WeatherAdvisory | null;
  nearbyHelp: Array<NearbyInfrastructurePoint & { distanceMetres: string }>;
  verifiedReports: CommunityReportDoc[];
  currentPos: LatLng;
  onReportsChanged: () => void;
  onGoToProfile: () => void;
}

const INPUT_CLASS =
  'w-full h-10 rounded-lg bg-[#F2F5F7] dark:bg-[#282A2D] border border-[#DDE5E8] dark:border-[#3C4043] px-3 text-[13px] text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#5E6368] focus:outline-none focus:border-[#007B83] dark:focus:border-[#56C8D0]';

function formatDist(metres: string): string {
  const n = Number(metres);
  return n >= 1000 ? `${(n / 1000).toFixed(2)} km` : `${Math.round(n)} m`;
}

export const SafetyView: React.FC<SafetyViewProps> = ({
  lang,
  user,
  isModerator,
  weather,
  nearbyHelp,
  verifiedReports,
  currentPos,
  onReportsChanged,
  onGoToProfile,
}) => {
  const [category, setCategory] = useState<ReportKind>('streetlight_out');
  const [areaName, setAreaName] = useState('');
  const [description, setDescription] = useState('');
  const [gpsVerified, setGpsVerified] = useState(false);
  const [reportPos, setReportPos] = useState<LatLng>(currentPos);
  const [submitting, setSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [modQueue, setModQueue] = useState<CommunityReportDoc[]>([]);
  const [modFilter, setModFilter] = useState<'all' | ReportStatus>('pending');
  const [modNotesById, setModNotesById] = useState<Record<string, string>>({});
  const [modBusyId, setModBusyId] = useState<string | null>(null);
  const [modError, setModError] = useState<string | null>(null);

  const activeVerifiedReports = filterActiveCommunityReports(verifiedReports);

  useEffect(() => {
    if (!gpsVerified) {
      setReportPos(currentPos);
    }
  }, [currentPos.lat, currentPos.lng, gpsVerified]);

  useEffect(() => {
    if (!isModerator) {
      setModQueue([]);
      return;
    }
    void listAllReportsForModerator()
      .then(setModQueue)
      .catch(() => {});
  }, [isModerator, verifiedReports.length]);

  const handleVerifyGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setSubmitError('GPS geolocation is not supported in this browser.');
      return;
    }
    setSubmitError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setReportPos({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setGpsVerified(true);
      },
      (err) => {
        setGpsVerified(false);
        setSubmitError(
          err.code === 1
            ? 'Location access blocked — enable browser GPS or submit with your selected map point.'
            : 'Unable to lock GPS right now. Using your selected map location instead.',
        );
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setSubmitSuccess(false);
    if (areaName.trim().length < 2 || description.trim().length < 8) {
      setSubmitError('Enter the street/neighbourhood name and at least 8 characters describing the condition.');
      return;
    }
    setSubmitting(true);
    try {
      await submitCommunityReport({
        category,
        areaName: areaName.trim(),
        description: description.trim(),
        lat: reportPos.lat,
        lng: reportPos.lng,
        gpsVerified,
      });
      setAreaName('');
      setDescription('');
      setGpsVerified(false);
      setSubmitSuccess(true);
      onReportsChanged();
      if (isModerator) {
        const updated = await listAllReportsForModerator();
        setModQueue(updated);
      }
    } catch (err) {
      setSubmitError(formatUserFacingError(err, 'Unable to submit report.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleModerate = async (
    reportId: string,
    status: 'verified' | 'resolved' | 'dismissed',
  ) => {
    setModBusyId(reportId);
    setModError(null);
    try {
      const customNote = (modNotesById[reportId] ?? '').trim();
      await moderateCommunityReport(
        reportId,
        status,
        customNote ||
          (status === 'verified'
            ? 'Verified by Chennai Nightmaps moderator'
            : status === 'resolved'
              ? 'Condition reported cleared'
              : 'Dismissed during review'),
      );
      setModNotesById((prev) => {
        const next = { ...prev };
        delete next[reportId];
        return next;
      });
      const updated = await listAllReportsForModerator();
      setModQueue(updated);
      onReportsChanged();
    } catch (err) {
      setModError(formatUserFacingError(err, 'Unable to update report status.'));
    } finally {
      setModBusyId(null);
    }
  };

  const modCounts = {
    pending: modQueue.filter((r) => r.status === 'pending').length,
    verified: modQueue.filter((r) => r.status === 'verified').length,
    resolved: modQueue.filter((r) => r.status === 'resolved').length,
    dismissed: modQueue.filter((r) => r.status === 'dismissed').length,
    all: modQueue.length,
  };
  const filteredModQueue =
    modFilter === 'all' ? modQueue : modQueue.filter((r) => r.status === modFilter);

  return (
    <div className="bg-white dark:bg-[#1F2022] text-[#1F1F1F] dark:text-[#E8EAED] divide-y divide-[#E3E8EC] dark:divide-[#3C4043] pb-24 md:pb-6">
      <header className="px-4 pt-4 pb-3">
        <h1 className="text-[19px] font-semibold tracking-[-0.01em] text-[#1F1F1F] dark:text-[#E8EAED]">
          {t(lang, 'safetyTitle')}
        </h1>
      </header>

      {/* Live Weather & Flooding Watch */}
      {weather && (
        <section className="px-4 py-3.5 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="h-9 w-9 rounded-full bg-[#D3F0F4] dark:bg-[#007B83]/30 text-[#007B83] dark:text-[#56C8D0] flex items-center justify-center shrink-0">
              <CloudRain className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[13px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
                {t(lang, 'weatherCardTitle')} · {weather.temperatureC}°C ({weather.weatherLabel})
              </h2>
              <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6] mt-0.5 leading-snug">
                {weather.advisoryText}
              </p>
              <p className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6] mt-1">
                {weather.provenance.source} · {new Date(weather.provenance.lastVerifiedUtc).toLocaleTimeString()}
              </p>
            </div>
          </div>
          <span
            className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium shrink-0 ${
              weather.floodRisk === 'high'
                ? 'bg-[#FCE8E6] dark:bg-[#D93025]/20 text-[#C5221F] dark:text-[#F28B82]'
                : weather.floodRisk === 'watch'
                  ? 'bg-[#FEF7E0] dark:bg-[#F9AB00]/15 text-[#B06000] dark:text-[#FDD663]'
                  : 'bg-[#B9E8C4] dark:bg-[#146C2E]/35 text-[#146C2E] dark:text-[#6DD58C]'
            }`}
          >
            {weather.floodRisk === 'high'
              ? 'Flood Alert'
              : weather.floodRisk === 'watch'
                ? 'Rain Watch'
                : 'Roads Dry'}
          </span>
        </section>
      )}

      {/* Community Condition Reporting */}
      <section className="px-4 py-4 space-y-3">
        <h2 className="text-[14px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED] flex items-center gap-1.5">
          <Flag className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0]" />
          {t(lang, 'reportConditionTitle')}
        </h2>

        {!user ? (
          <div className="rounded-xl bg-[#EEF4FA] dark:bg-[#24323F] p-3.5 space-y-2.5">
            <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6] leading-relaxed">
              {t(lang, 'reportSignInPrompt')}
            </p>
            <button
              type="button"
              onClick={onGoToProfile}
              className="h-9 px-4 rounded-full bg-[#007B83] hover:bg-[#00636A] text-white font-medium text-[12px]"
            >
              {t(lang, 'signInGoogle')}
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmitReport(e)} className="space-y-3">
            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-[#5E6368] dark:text-[#9AA0A6]">
                {t(lang, 'reportCategory')}
              </span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ReportKind)}
                className={INPUT_CLASS}
              >
                <option value="streetlight_out">Streetlight outage</option>
                <option value="road_closure">Road closure / construction</option>
                <option value="flooding">Waterlogging / flooding</option>
                <option value="unsafe_footpath">Damaged or blocked footpath</option>
                <option value="obstruction">Path obstruction</option>
                <option value="gathering_hazard">Late-night gathering caution</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-[#5E6368] dark:text-[#9AA0A6]">
                {t(lang, 'reportArea')}
              </span>
              <input
                type="text"
                required
                maxLength={120}
                value={areaName}
                onChange={(e) => setAreaName(e.target.value)}
                placeholder="e.g. Sardar Patel Rd near IIT Gate"
                className={INPUT_CLASS}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-[#5E6368] dark:text-[#9AA0A6]">
                {t(lang, 'reportDetails')}
              </span>
              <textarea
                rows={3}
                required
                minLength={8}
                maxLength={400}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe exact landmark, side of road, and how commuters can walk around it."
                className="w-full rounded-lg bg-[#F2F5F7] dark:bg-[#282A2D] border border-[#DDE5E8] dark:border-[#3C4043] p-3 text-[13px] text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#5E6368] focus:outline-none focus:border-[#007B83] dark:focus:border-[#56C8D0]"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                onClick={handleVerifyGps}
                className={`h-9 px-3 rounded-full border text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors ${
                  gpsVerified
                    ? 'border-[#007B83] bg-[#D3F0F4] dark:bg-[#007B83]/35 text-[#004F54] dark:text-[#8CE0E5]'
                    : 'border-[#DDE5E8] dark:border-[#3C4043] text-[#1F1F1F] dark:text-[#E8EAED] hover:bg-[#F2F5F7] dark:hover:bg-[#303134]'
                }`}
              >
                <LocateFixed className="w-3.5 h-3.5" />
                {gpsVerified ? 'GPS attached' : t(lang, 'attachGps')}
              </button>

              <button
                type="submit"
                disabled={submitting}
                className="h-9 px-4 rounded-full bg-[#007B83] hover:bg-[#00636A] dark:bg-[#56C8D0] dark:hover:bg-[#3BB5BE] text-white dark:text-[#0A2225] font-medium text-[12px] disabled:opacity-50"
              >
                {submitting ? 'Submitting...' : t(lang, 'submitReport')}
              </button>
            </div>

            {submitError && <p className="text-[12px] text-[#D93025] dark:text-[#F28B82]">{submitError}</p>}
            {submitSuccess && (
              <p className="text-[12px] text-[#007B83] dark:text-[#56C8D0] font-medium flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                {t(lang, 'reportSubmitted')}
              </p>
            )}
          </form>
        )}
      </section>

      {/* Moderator Verification Dashboard */}
      {isModerator && (
        <section className="px-4 py-4 space-y-3" data-testid="moderator-dashboard">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0]" />
              {t(lang, 'moderationTitle')}
            </h2>
            <span className="text-[12px] font-medium text-[#007B83] dark:text-[#56C8D0] tabular-nums">
              {modCounts.pending} pending · {modQueue.length} total
            </span>
          </div>

          {/* Lifecycle Status Filter Tabs */}
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter moderation queue">
            {(
              [
                { id: 'pending', label: `Pending (${modCounts.pending})` },
                { id: 'verified', label: `Verified (${modCounts.verified})` },
                { id: 'resolved', label: `Resolved (${modCounts.resolved})` },
                { id: 'dismissed', label: `Dismissed (${modCounts.dismissed})` },
                { id: 'all', label: `All (${modCounts.all})` },
              ] as const
            ).map((tab) => {
              const active = modFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setModFilter(tab.id)}
                  className={`h-7 px-2.5 rounded-full text-[11px] font-medium transition-colors ${
                    active
                      ? 'bg-[#007B83] text-white'
                      : 'bg-[#F2F5F7] dark:bg-[#282A2D] text-[#5E6368] dark:text-[#9AA0A6] hover:bg-[#E3E8EC] dark:hover:bg-[#35373B]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {modError && (
            <p className="text-[12px] text-[#D93025] dark:text-[#F28B82]">{modError}</p>
          )}

          {filteredModQueue.length === 0 ? (
            <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6]">
              No community reports in the {modFilter} queue.
            </p>
          ) : (
            <div className="divide-y divide-[#E3E8EC] dark:divide-[#3C4043]">
              {filteredModQueue.map((rep) => {
                const expiry = getReportExpiryInfo(rep);
                return (
                  <div key={rep.id} className="py-3 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="font-medium text-[#1F1F1F] dark:text-[#E8EAED]">
                        {rep.areaName} · {rep.category.replace(/_/g, ' ')}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {rep.status === 'verified' && expiry.isExpired && (
                          <span className="px-2 py-0.5 rounded-full bg-[#FEF7E0] dark:bg-[#F9AB00]/15 text-[#B06000] dark:text-[#FDD663] font-medium text-[10px]">
                            Auto-expired
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-full bg-[#F2F5F7] dark:bg-[#282A2D] font-medium uppercase text-[10px] text-[#5E6368] dark:text-[#9AA0A6]">
                          {rep.status}
                        </span>
                      </div>
                    </div>
                    <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6]">{rep.description}</p>
                    <div className="text-[11px] text-[#80868B] flex flex-wrap gap-2 tabular-nums">
                      <span>By {rep.authorLabel}</span>
                      <span>·</span>
                      <span>{rep.gpsVerified ? 'GPS verified' : 'Map pin'}</span>
                      {expiry.remainingHours !== null && (
                        <>
                          <span>·</span>
                          <span>
                            {expiry.isExpired
                              ? `TTL (${expiry.ttlHours}h) elapsed`
                              : `Expires in ${expiry.remainingHours}h`}
                          </span>
                        </>
                      )}
                    </div>
                    {rep.moderatorNote && (
                      <p className="text-[11px] text-[#004F54] dark:text-[#8CE0E5] bg-[#F2F5F7] dark:bg-[#282A2D] rounded-lg px-2.5 py-1">
                        Note: {rep.moderatorNote}
                      </p>
                    )}
                    <input
                      type="text"
                      maxLength={240}
                      value={modNotesById[rep.id] ?? ''}
                      onChange={(e) =>
                        setModNotesById((prev) => ({ ...prev, [rep.id]: e.target.value }))
                      }
                      placeholder="Optional moderator note (visible on review)"
                      className="w-full h-8 rounded-lg bg-[#F2F5F7] dark:bg-[#282A2D] border border-[#DDE5E8] dark:border-[#3C4043] px-2.5 text-[11.5px] text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#5E6368] focus:outline-none focus:border-[#007B83]"
                    />
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {rep.status !== 'verified' && (
                        <button
                          type="button"
                          disabled={modBusyId === rep.id}
                          onClick={() => void handleModerate(rep.id, 'verified')}
                          className="px-3 py-1 rounded-full bg-[#007B83] hover:bg-[#00636A] text-white text-[11px] font-medium"
                        >
                          {t(lang, 'approveVerify')}
                        </button>
                      )}
                      {rep.status !== 'resolved' && (
                        <button
                          type="button"
                          disabled={modBusyId === rep.id}
                          onClick={() => void handleModerate(rep.id, 'resolved')}
                          className="px-3 py-1 rounded-full bg-[#D3F0F4] text-[#004F54] text-[11px] font-medium"
                        >
                          {t(lang, 'resolveReport')}
                        </button>
                      )}
                      {rep.status !== 'dismissed' && (
                        <button
                          type="button"
                          disabled={modBusyId === rep.id}
                          onClick={() => void handleModerate(rep.id, 'dismissed')}
                          className="px-3 py-1 rounded-full border border-[#DDE5E8] dark:border-[#3C4043] text-[#5E6368] dark:text-[#9AA0A6] text-[11px] font-medium"
                        >
                          {t(lang, 'dismissReport')}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Verified Community Advisories (auto-filters expired temporary advisories) */}
      <section className="px-4 py-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[14px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED] flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-[#E8710A] dark:text-[#FDD663]" />
            {t(lang, 'verifiedReportsTitle')}
          </h2>
          {activeVerifiedReports.length > 0 && (
            <span className="text-[11px] font-medium text-[#5E6368] dark:text-[#9AA0A6]">
              {activeVerifiedReports.length} active
            </span>
          )}
        </div>
        {activeVerifiedReports.length === 0 ? (
          <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6]">
            No active moderator-verified road closures or street advisories right now.
          </p>
        ) : (
          <div className="divide-y divide-[#E3E8EC] dark:divide-[#3C4043]">
            {activeVerifiedReports.map((r) => {
              const expiry = getReportExpiryInfo(r);
              return (
                <div key={r.id} className="py-2.5 text-[12px] space-y-0.5">
                  <div className="font-medium text-[#1F1F1F] dark:text-[#E8EAED]">
                    {r.areaName} · {r.category.replace(/_/g, ' ')}
                  </div>
                  <p className="text-[#5E6368] dark:text-[#9AA0A6]">{r.description}</p>
                  <div className="text-[11px] text-[#80868B] tabular-nums">
                    Moderator verified {r.gpsVerified ? '· GPS tagged' : ''}
                    {expiry.remainingHours ? ` · Auto-expires in ${expiry.remainingHours}h` : ''}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Verified Nearby Police, 24/7 Hospitals & Pharmacies */}
      <section className="px-4 py-4 space-y-2">
        <h2 className="text-[14px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
          {t(lang, 'nearestHelpTitle')}
        </h2>
        <div className="divide-y divide-[#E3E8EC] dark:divide-[#3C4043]">
          {nearbyHelp.slice(0, 8).map((item) => (
            <div key={item.id} className="py-3 flex items-start justify-between gap-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#1F1F1F] dark:text-[#E8EAED]">
                  {item.category === 'police' ? (
                    <Shield className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0] shrink-0" />
                  ) : item.category === 'hospital' ? (
                    <Stethoscope className="w-3.5 h-3.5 text-[#D93025] shrink-0" />
                  ) : (
                    <Store className="w-3.5 h-3.5 text-[#146C2E] dark:text-[#6DD58C] shrink-0" />
                  )}
                  <span className="truncate">
                    {lang === 'ta' && item.tamilName ? item.tamilName : item.name}
                  </span>
                </div>
                <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6] mt-0.5">{item.address}</p>
                <p className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6] mt-0.5 tabular-nums">
                  {formatDist(item.distanceMetres)} · {item.openHours}
                </p>
                <p className="text-[10px] text-[#5E6368] dark:text-[#9AA0A6] mt-0.5">
                  {item.provenance.source} · {item.provenance.lastVerifiedUtc.slice(0, 10)}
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
      </section>
    </div>
  );
};
