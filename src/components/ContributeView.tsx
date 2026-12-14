import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  Flag,
  Lightbulb,
  LocateFixed,
  MapPin,
  PlusCircle,
  ShieldCheck,
  Store,
} from 'lucide-react';
import type { LatLng } from '../domain/types';
import {
  submitAreaRating,
  submitCommunityReport,
  type CommunityReportDoc,
  type ReportKind,
} from '../lib/firestoreService';
import { formatUserFacingError } from '../lib/firebase';
import { t, type Lang } from '../i18n/translations';

type ContributeTab = 'condition' | 'rating' | 'safe_spot';

interface CommunitySpotItem {
  id?: string;
  responderId?: string;
  name: string;
  zoneName: string;
  roleTitle: string;
  openHours: string;
  phoneDisplay: string;
  tier: string;
}

interface ContributeViewProps {
  lang: Lang;
  user: User | null;
  currentPos: LatLng;
  userGps: LatLng | null;
  gpsBusy?: boolean;
  verifiedReports: CommunityReportDoc[];
  onRequestGps: () => void;
  onReportsChanged: () => void;
  onGoToProfile: () => void;
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const INPUT_CLASS =
  'w-full h-10 rounded-lg bg-[#F2F5F7] dark:bg-[#282A2D] border border-[#DDE5E8] dark:border-[#3C4043] px-3 text-[13px] text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#5E6368] focus:outline-none focus:border-[#007B83] dark:focus:border-[#56C8D0] transition-colors';

const TEXTAREA_CLASS =
  'w-full rounded-lg bg-[#F2F5F7] dark:bg-[#282A2D] border border-[#DDE5E8] dark:border-[#3C4043] p-3 text-[13px] text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#5E6368] focus:outline-none focus:border-[#007B83] dark:focus:border-[#56C8D0] transition-colors';

export const ContributeView: React.FC<ContributeViewProps> = ({
  lang,
  user,
  currentPos,
  userGps,
  gpsBusy = false,
  verifiedReports,
  onRequestGps,
  onReportsChanged,
  onGoToProfile,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<ContributeTab>('condition');

  // 1. Street Condition Form
  const [category, setCategory] = useState<ReportKind>('streetlight_out');
  const [areaName, setAreaName] = useState('');
  const [description, setDescription] = useState('');
  const [gpsAttached, setGpsAttached] = useState(Boolean(userGps));
  const [conditionBusy, setConditionBusy] = useState(false);
  const [conditionSuccess, setConditionSuccess] = useState<string | null>(null);
  const [conditionError, setConditionError] = useState<string | null>(null);

  // 2. Qualitative Street Rating Form
  const [ratingArea, setRatingArea] = useState('');
  const [lightingQuality, setLightingQuality] = useState<'well_lit' | 'partial' | 'dark'>('well_lit');
  const [footpathQuality, setFootpathQuality] = useState<'good' | 'uneven' | 'blocked'>('good');
  const [crowdPresence, setCrowdPresence] = useState<'active' | 'moderate' | 'quiet'>('moderate');
  const [ratingNote, setRatingNote] = useState('');
  const [ratingBusy, setRatingBusy] = useState(false);
  const [ratingSuccess, setRatingSuccess] = useState<string | null>(null);
  const [ratingError, setRatingError] = useState<string | null>(null);

  // 3. Add 24h Safe Spot Form
  const [spotName, setSpotName] = useState('');
  const [spotArea, setSpotArea] = useState('');
  const [spotTier, setSpotTier] = useState<'shopkeeper_guard' | 'transit_security' | 'police'>('shopkeeper_guard');
  const [spotHours, setSpotHours] = useState('Open 24/7');
  const [spotPhone, setSpotPhone] = useState('');
  const [spotBusy, setSpotBusy] = useState(false);
  const [spotSuccess, setSpotSuccess] = useState<string | null>(null);
  const [spotError, setSpotError] = useState<string | null>(null);

  // Recent Community Contributions
  const [safeSpots, setSafeSpots] = useState<CommunitySpotItem[]>([]);
  const [localConditionFeed, setLocalConditionFeed] = useState<
    Array<{ id: string; areaName: string; category: string; description: string; status: string }>
  >([]);

  const loadSafeSpots = async () => {
    try {
      const res = await fetch('/api/v1/marketplace', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { responders?: CommunitySpotItem[] };
      if (Array.isArray(data.responders)) {
        setSafeSpots(data.responders);
      }
    } catch {
      // Offline / transient
    }
  };

  useEffect(() => {
    void loadSafeSpots();
  }, []);

  useEffect(() => {
    if (userGps) setGpsAttached(true);
  }, [userGps]);

  const pinPos = userGps ?? currentPos;

  const handleAttachCurrentGps = () => {
    onRequestGps();
    setGpsAttached(true);
  };

  const handleSubmitCondition = async (e: React.FormEvent) => {
    e.preventDefault();
    setConditionError(null);
    setConditionSuccess(null);
    if (areaName.trim().length < 2 || description.trim().length < 8) {
      setConditionError('Provide the street or area name and at least 8 characters describing the condition.');
      return;
    }

    setConditionBusy(true);
    try {
      if (user?.emailVerified) {
        await submitCommunityReport({
          category,
          areaName: areaName.trim(),
          description: description.trim(),
          lat: pinPos.lat,
          lng: pinPos.lng,
          gpsVerified: Boolean(userGps),
        });
        onReportsChanged();
      } else {
        const res = await fetch('/api/v1/mishaps', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': makeUuid(),
          },
          body: JSON.stringify({
            zoneId: 'chennai-metro',
            category: category === 'gathering_hazard' ? 'late_night_gathering' : 'unsafe_lighting',
            severity: 'advisory',
            title: areaName.trim().slice(0, 120),
            description: description.trim(),
            position: { lat: pinPos.lat, lng: pinPos.lng },
            occurredAtUtc: new Date().toISOString(),
            activeHoursNote: 'Community report',
          }),
        });
        if (!res.ok) {
          throw new Error('Could not save your street report. Please check your details and try again.');
        }
      }

      setLocalConditionFeed((prev) => [
        {
          id: `contrib-${Date.now()}`,
          areaName: areaName.trim(),
          category: category.replace(/_/g, ' '),
          description: description.trim(),
          status: user?.emailVerified ? 'Submitted to moderation queue' : 'Logged locally & queued',
        },
        ...prev,
      ]);
      setAreaName('');
      setDescription('');
      setConditionSuccess(t(lang, 'contributeSavedMsg'));
    } catch (err) {
      setConditionError(formatUserFacingError(err, 'Unable to submit condition report.'));
    } finally {
      setConditionBusy(false);
    }
  };

  const handleSubmitRating = async (e: React.FormEvent) => {
    e.preventDefault();
    setRatingError(null);
    setRatingSuccess(null);
    if (ratingArea.trim().length < 2) {
      setRatingError('Enter the street or neighbourhood you walked through.');
      return;
    }

    setRatingBusy(true);
    try {
      if (user?.emailVerified) {
        await submitAreaRating({
          areaName: ratingArea.trim(),
          lightingQuality,
          footpathQuality,
          crowdPresence,
          note: ratingNote.trim(),
          lat: pinPos.lat,
          lng: pinPos.lng,
        });
      } else {
        const res = await fetch('/api/v1/ratings', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': makeUuid(),
          },
          body: JSON.stringify({
            zoneId: ratingArea.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48) || 'chennai',
            stars: lightingQuality === 'well_lit' ? 5 : lightingQuality === 'partial' ? 3 : 2,
            lightingStars: lightingQuality === 'well_lit' ? 5 : lightingQuality === 'partial' ? 3 : 1,
            residentialPresence:
              crowdPresence === 'active'
                ? 'strong_guards'
                : crowdPresence === 'moderate'
                  ? 'moderate_activity'
                  : 'isolated',
            gatheringObserved: false,
            comment: `${ratingArea.trim()}: footpath ${footpathQuality}. ${ratingNote.trim()}`.slice(0, 300),
          }),
        });
        if (!res.ok) {
          throw new Error('Could not save your street rating. Please try again.');
        }
      }

      setRatingArea('');
      setRatingNote('');
      setRatingSuccess('Thank you — your lighting & footpath update has been recorded.');
    } catch (err) {
      setRatingError(formatUserFacingError(err, 'Unable to save street rating.'));
    } finally {
      setRatingBusy(false);
    }
  };

  const handleSubmitSafeSpot = async (e: React.FormEvent) => {
    e.preventDefault();
    setSpotError(null);
    setSpotSuccess(null);
    if (spotName.trim().length < 3 || spotArea.trim().length < 2) {
      setSpotError('Enter the place name (min 3 characters) and neighbourhood.');
      return;
    }
    const cleanHours = spotHours.trim();
    const cleanPhone = spotPhone.trim();
    if ((cleanHours && cleanHours.length < 3) || (cleanPhone && cleanPhone.length < 3)) {
      setSpotError('Optional hours and phone must be at least 3 characters if provided.');
      return;
    }

    setSpotBusy(true);
    try {
      const res = await fetch('/api/v1/marketplace/responders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': makeUuid(),
        },
        body: JSON.stringify({
          tier: spotTier,
          zoneId: spotArea.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48) || 'chennai',
          zoneName: spotArea.trim(),
          name: spotName.trim(),
          roleTitle:
            spotTier === 'police'
              ? 'Police Assistance Booth'
              : spotTier === 'transit_security'
                ? 'Transit Security Desk'
                : '24/7 Safe Haven & Open Shop',
          openHours: spotHours.trim() || 'Open 24/7',
          phoneDisplay: spotPhone.trim() || 'In-person help desk',
          capabilities: ['Well-lit entrance', 'Late-night commuter shelter'],
          position: { lat: pinPos.lat, lng: pinPos.lng },
        }),
      });
      if (!res.ok) {
        throw new Error('Could not add this safe spot. Check all fields and try again.');
      }
      await loadSafeSpots();
      setSpotName('');
      setSpotArea('');
      setSpotPhone('');
      setSpotSuccess('Safe spot added to the Chennai community directory.');
    } catch (err) {
      setSpotError(formatUserFacingError(err, 'Unable to add safe spot.'));
    } finally {
      setSpotBusy(false);
    }
  };

  return (
    <div className="bg-white dark:bg-[#1F2022] text-[#1F1F1F] dark:text-[#E8EAED] divide-y divide-[#E3E8EC] dark:divide-[#3C4043] pb-24 md:pb-6">
      {/* Header */}
      <header className="px-4 pt-4 pb-3 space-y-2.5">
        <div className="space-y-0.5">
          <h1 className="text-[19px] font-semibold tracking-[-0.01em] text-[#1F1F1F] dark:text-[#E8EAED]">
            {t(lang, 'contributeTitle')}
          </h1>
          <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6] leading-relaxed">
            {t(lang, 'contributeSubtitle')}
          </p>
        </div>

        <button
          type="button"
          onClick={handleAttachCurrentGps}
          disabled={gpsBusy}
          className="h-9 px-3.5 rounded-full border border-[#DDE5E8] dark:border-[#3C4043] bg-white dark:bg-[#282A2D] hover:bg-[#F2F5F7] dark:hover:bg-[#303134] text-[12px] font-medium text-[#1F1F1F] dark:text-[#E8EAED] inline-flex items-center gap-2 transition-colors"
        >
          <LocateFixed className={`w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0] ${gpsBusy ? 'animate-spin' : ''}`} />
          <span className="tabular-nums">
            {userGps
              ? `GPS Locked (${userGps.lat.toFixed(4)}, ${userGps.lng.toFixed(4)})`
              : t(lang, 'showCurrentLocation')}
          </span>
        </button>
      </header>

      {/* Google Maps Underlined Sub-Tabs */}
      <div
        role="tablist"
        aria-label={t(lang, 'contributeTitle')}
        className="grid grid-cols-3 px-2"
      >
        {(
          [
            { id: 'condition' as const, label: t(lang, 'contribTabCondition'), icon: Flag },
            { id: 'rating' as const, label: t(lang, 'contribTabLighting'), icon: Lightbulb },
            { id: 'safe_spot' as const, label: t(lang, 'contribTabSafeSpot'), icon: Store },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveSubTab(tab.id)}
              className={`h-11 px-2 text-[12px] font-medium flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                active
                  ? 'border-[#007B83] dark:border-[#56C8D0] text-[#007B83] dark:text-[#56C8D0]'
                  : 'border-transparent text-[#5E6368] dark:text-[#9AA0A6] hover:text-[#1F1F1F] dark:hover:text-[#E8EAED]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Form Section */}
      <section className="px-4 py-4 space-y-4">
        {!user && (
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#E3E8EC] dark:border-[#3C4043] text-[12px] text-[#5E6368] dark:text-[#9AA0A6]">
            <span>Contributing as guest.</span>
            <button
              type="button"
              onClick={onGoToProfile}
              className="font-medium text-[#007B83] dark:text-[#56C8D0] hover:underline whitespace-nowrap"
            >
              {t(lang, 'signInGoogle')}
            </button>
          </div>
        )}

        {/* TAB 1: Report Street Condition */}
        {activeSubTab === 'condition' && (
          <form onSubmit={(e) => void handleSubmitCondition(e)} className="space-y-3.5">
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
                <option value="road_closure">Road closure / Metro work</option>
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
                placeholder="Describe exact landmark, lighting visibility, and the safest side to walk."
                className={TEXTAREA_CLASS}
              />
            </label>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6] inline-flex items-center gap-1 tabular-nums min-w-0 truncate">
                <MapPin className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0] shrink-0" />
                {gpsAttached && userGps
                  ? `GPS: ${pinPos.lat.toFixed(4)}, ${pinPos.lng.toFixed(4)}`
                  : `Pin: ${pinPos.lat.toFixed(4)}, ${pinPos.lng.toFixed(4)}`}
              </span>
              <button
                type="submit"
                disabled={conditionBusy}
                className="h-9 px-4 rounded-full bg-[#007B83] hover:bg-[#00636A] dark:bg-[#56C8D0] dark:hover:bg-[#3BB5BE] text-white dark:text-[#0A2225] font-medium text-[13px] inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 shrink-0"
              >
                <PlusCircle className="w-4 h-4" />
                {conditionBusy ? 'Submitting...' : t(lang, 'submitReport')}
              </button>
            </div>

            {conditionError && <p className="text-[12px] text-[#D93025] dark:text-[#F28B82]">{conditionError}</p>}
            {conditionSuccess && (
              <p className="text-[12px] text-[#007B83] dark:text-[#56C8D0] font-medium flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {conditionSuccess}
              </p>
            )}
          </form>
        )}

        {/* TAB 2: Qualitative Lighting & Footpath Update */}
        {activeSubTab === 'rating' && (
          <form onSubmit={(e) => void handleSubmitRating(e)} className="space-y-3.5">
            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-[#5E6368] dark:text-[#9AA0A6]">
                Street or neighbourhood walked
              </span>
              <input
                type="text"
                required
                maxLength={120}
                value={ratingArea}
                onChange={(e) => setRatingArea(e.target.value)}
                placeholder="e.g. LB Road Adyar, T. Nagar Usman Rd"
                className={INPUT_CLASS}
              />
            </label>

            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-[12px] font-medium text-[#5E6368] dark:text-[#9AA0A6]">Streetlighting</span>
                <select
                  value={lightingQuality}
                  onChange={(e) => setLightingQuality(e.target.value as 'well_lit' | 'partial' | 'dark')}
                  className={INPUT_CLASS}
                >
                  <option value="well_lit">Well lit</option>
                  <option value="partial">Partially lit</option>
                  <option value="dark">Dark / bulbs out</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[12px] font-medium text-[#5E6368] dark:text-[#9AA0A6]">Footpath quality</span>
                <select
                  value={footpathQuality}
                  onChange={(e) => setFootpathQuality(e.target.value as 'good' | 'uneven' | 'blocked')}
                  className={INPUT_CLASS}
                >
                  <option value="good">Clear &amp; walkable</option>
                  <option value="uneven">Uneven / wet</option>
                  <option value="blocked">Blocked / under repair</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[12px] font-medium text-[#5E6368] dark:text-[#9AA0A6]">Evening activity</span>
                <select
                  value={crowdPresence}
                  onChange={(e) => setCrowdPresence(e.target.value as 'active' | 'moderate' | 'quiet')}
                  className={INPUT_CLASS}
                >
                  <option value="active">Active shops &amp; guards</option>
                  <option value="moderate">Moderate commuter presence</option>
                  <option value="quiet">Quiet stretch</option>
                </select>
              </label>
            </div>

            <textarea
              rows={2}
              maxLength={240}
              value={ratingNote}
              onChange={(e) => setRatingNote(e.target.value)}
              placeholder="Optional note on open shops, apartment security gates, or bus stop visibility..."
              className={TEXTAREA_CLASS}
            />

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={ratingBusy}
                className="h-9 px-5 rounded-full bg-[#007B83] hover:bg-[#00636A] dark:bg-[#56C8D0] dark:hover:bg-[#3BB5BE] text-white dark:text-[#0A2225] font-medium text-[13px] transition-colors disabled:opacity-50"
              >
                {ratingBusy ? 'Saving...' : t(lang, 'rateAreaSubmit')}
              </button>
            </div>

            {ratingError && <p className="text-[12px] text-[#D93025] dark:text-[#F28B82]">{ratingError}</p>}
            {ratingSuccess && (
              <p className="text-[12px] text-[#007B83] dark:text-[#56C8D0] font-medium flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {ratingSuccess}
              </p>
            )}
          </form>
        )}

        {/* TAB 3: Add 24h Safe Spot / Open Shop / Security Desk */}
        {activeSubTab === 'safe_spot' && (
          <form onSubmit={(e) => void handleSubmitSafeSpot(e)} className="space-y-3.5">
            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-[#5E6368] dark:text-[#9AA0A6]">
                Safe spot name
              </span>
              <input
                type="text"
                required
                minLength={3}
                maxLength={100}
                value={spotName}
                onChange={(e) => setSpotName(e.target.value)}
                placeholder="e.g. MedPlus 24/7 Pharmacy, Adyar"
                className={INPUT_CLASS}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-[#5E6368] dark:text-[#9AA0A6]">
                Neighbourhood / Road
              </span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={spotArea}
                onChange={(e) => setSpotArea(e.target.value)}
                placeholder="e.g. Besant Nagar 2nd Ave"
                className={INPUT_CLASS}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-[#5E6368] dark:text-[#9AA0A6]">
                Support type
              </span>
              <select
                value={spotTier}
                onChange={(e) =>
                  setSpotTier(e.target.value as 'shopkeeper_guard' | 'transit_security' | 'police')
                }
                className={INPUT_CLASS}
              >
                <option value="shopkeeper_guard">24/7 Open Shop / Pharmacy / Guarded Gate</option>
                <option value="transit_security">Metro / Bus Transit Security Desk</option>
                <option value="police">Police Outpost / Beat Booth</option>
              </select>
            </label>

            <div className="space-y-1">
              <span className="text-[12px] font-medium text-[#5E6368] dark:text-[#9AA0A6]">
                Hours &amp; Phone (optional)
              </span>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  maxLength={50}
                  value={spotHours}
                  onChange={(e) => setSpotHours(e.target.value)}
                  placeholder="Open 24/7"
                  className={INPUT_CLASS}
                />
                <input
                  type="tel"
                  maxLength={30}
                  value={spotPhone}
                  onChange={(e) => setSpotPhone(e.target.value)}
                  placeholder="Phone"
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6] tabular-nums">
                Pin: {pinPos.lat.toFixed(4)}, {pinPos.lng.toFixed(4)}
              </span>
              <button
                type="submit"
                disabled={spotBusy}
                className="h-9 px-4 rounded-full bg-[#007B83] hover:bg-[#00636A] dark:bg-[#56C8D0] dark:hover:bg-[#3BB5BE] text-white dark:text-[#0A2225] font-medium text-[13px] inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <ShieldCheck className="w-4 h-4" />
                {spotBusy ? 'Adding...' : t(lang, 'addSafeSpotButton')}
              </button>
            </div>

            {spotError && <p className="text-[12px] text-[#D93025] dark:text-[#F28B82]">{spotError}</p>}
            {spotSuccess && (
              <p className="text-[12px] text-[#007B83] dark:text-[#56C8D0] font-medium flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {spotSuccess}
              </p>
            )}
          </form>
        )}
      </section>

      {/* Community Safe Spots List */}
      <section className="px-4 py-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-[13px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
            {t(lang, 'communitySafeSpotsTitle')}
          </h2>
          <span className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6] tabular-nums">
            {safeSpots.length} listed
          </span>
        </div>
        {safeSpots.length === 0 ? (
          <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6]">
            Add a 24-hour pharmacy, guarded gate, or transit desk to help late-night commuters.
          </p>
        ) : (
          <div className="divide-y divide-[#E3E8EC] dark:divide-[#3C4043]">
            {safeSpots.slice(0, 6).map((spot, idx) => (
              <div key={spot.id ?? spot.responderId ?? `${spot.name}-${idx}`} className="py-2.5 space-y-0.5">
                <div className="text-[13px] font-medium text-[#1F1F1F] dark:text-[#E8EAED]">
                  {spot.name}
                </div>
                <div className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6]">
                  {spot.zoneName} · {spot.openHours} · {spot.phoneDisplay}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Recent Contributions List */}
      <section className="px-4 py-4 space-y-2.5">
        <h2 className="text-[13px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
          {t(lang, 'recentContributionsTitle')}
        </h2>
        {localConditionFeed.length === 0 && verifiedReports.length === 0 ? (
          <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6]">
            No recent street reports yet. Your updates help route commuters along well-lit paths.
          </p>
        ) : (
          <div className="divide-y divide-[#E3E8EC] dark:divide-[#3C4043]">
            {localConditionFeed.map((item) => (
              <div key={item.id} className="py-2.5 space-y-0.5 text-[12px]">
                <div className="font-medium text-[#1F1F1F] dark:text-[#E8EAED]">
                  {item.areaName} · {item.category}
                </div>
                <p className="text-[#5E6368] dark:text-[#9AA0A6]">{item.description}</p>
                <div className="text-[11px] text-[#007B83] dark:text-[#56C8D0]">{item.status}</div>
              </div>
            ))}
            {verifiedReports.slice(0, 5).map((r) => (
              <div key={r.id} className="py-2.5 space-y-0.5 text-[12px]">
                <div className="font-medium text-[#1F1F1F] dark:text-[#E8EAED]">
                  {r.areaName} · {r.category.replace(/_/g, ' ')}
                </div>
                <p className="text-[#5E6368] dark:text-[#9AA0A6]">{r.description}</p>
                <div className="text-[11px] text-[#007B83] dark:text-[#56C8D0]">
                  Moderator verified {r.gpsVerified ? '· GPS tagged' : ''}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
