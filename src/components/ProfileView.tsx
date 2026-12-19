import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Bookmark,
  Check,
  Globe,
  Home,
  LogIn,
  LogOut,
  Moon,
  Plus,
  ShieldCheck,
  Sun,
  SunMoon,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { getCachedRoutesCount } from '../lib/commuterApi';
import { formatUserFacingError } from '../lib/firebase';
import type {
  LanguageCode,
  SavedPlaceCategory,
  SavedPlaceDoc,
  ThemePreference,
} from '../lib/firestoreService';
import { useOnlineStatus } from '../hooks/usePWAInstall';
import { PWAInstallButton } from './PWAInstallButton';
import { LegalModal, type LegalTab } from './LegalModal';
import { t, type Lang } from '../i18n/translations';
import type { LatLng } from '../domain/types';

interface ProfileViewProps {
  lang: Lang;
  themePreference: ThemePreference;
  resolvedTheme: 'dark' | 'light';
  user: User | null;
  authBusy: boolean;
  isModerator: boolean;
  emergencyContactName: string;
  emergencyContactPhone: string;
  savedPlaces: SavedPlaceDoc[];
  currentMapCenter: LatLng;
  onSignInGoogle: () => void;
  onSignOut: () => void;
  onSaveEmergencyContact: (name: string, phone: string) => Promise<void>;
  onAddSavedPlace: (place: {
    label: string;
    category: SavedPlaceCategory;
    address: string;
    lat: number;
    lng: number;
  }) => Promise<void>;
  onDeleteSavedPlace: (id: string) => Promise<void>;
  onChangeLanguage: (lang: LanguageCode) => void;
  onChangeThemePreference: (pref: ThemePreference) => void;
  onSelectSavedDestination: (place: SavedPlaceDoc) => void;
  onOpenSetHome: () => void;
}

const INPUT_CLASS =
  'w-full h-10 rounded-lg bg-[#F2F5F7] dark:bg-[#282A2D] border border-[#DDE5E8] dark:border-[#3C4043] px-3 text-[13px] text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#5E6368] focus:outline-none focus:border-[#007B83] dark:focus:border-[#56C8D0]';

export const ProfileView: React.FC<ProfileViewProps> = ({
  lang,
  themePreference,
  resolvedTheme,
  user,
  authBusy,
  isModerator,
  emergencyContactName,
  emergencyContactPhone,
  savedPlaces,
  currentMapCenter,
  onSignInGoogle,
  onSignOut,
  onSaveEmergencyContact,
  onAddSavedPlace,
  onDeleteSavedPlace,
  onChangeLanguage,
  onChangeThemePreference,
  onSelectSavedDestination,
  onOpenSetHome,
}) => {
  const isOnline = useOnlineStatus();
  const [contactName, setContactName] = useState(emergencyContactName);
  const [contactPhone, setContactPhone] = useState(emergencyContactPhone);
  const [contactSaved, setContactSaved] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);

  const [newLabel, setNewLabel] = useState('');
  const [newCategory, setNewCategory] = useState<SavedPlaceCategory>('home');
  const [newAddress, setNewAddress] = useState('');
  const [addingPlace, setAddingPlace] = useState(false);
  const [placeError, setPlaceError] = useState<string | null>(null);
  const [legalTab, setLegalTab] = useState<LegalTab | null>(null);

  useEffect(() => {
    setContactName(emergencyContactName);
  }, [emergencyContactName]);

  useEffect(() => {
    setContactPhone(emergencyContactPhone);
  }, [emergencyContactPhone]);

  const cachedCount = getCachedRoutesCount();

  const handleSaveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    setContactError(null);
    try {
      await onSaveEmergencyContact(contactName.trim(), contactPhone.trim());
      setContactSaved(true);
      setTimeout(() => setContactSaved(false), 2500);
    } catch (err) {
      setContactError(formatUserFacingError(err, 'Unable to save emergency contact right now.'));
    }
  };

  const handleCreatePlace = async (e: React.FormEvent) => {
    e.preventDefault();
    setPlaceError(null);
    const trimmedLabel = newLabel.trim();
    const trimmedAddress = newAddress.trim();
    if (trimmedLabel.length < 1 || trimmedAddress.length < 2) {
      setPlaceError('Enter a label and an address (at least 2 characters).');
      return;
    }
    setAddingPlace(true);
    try {
      await onAddSavedPlace({
        label: trimmedLabel,
        category: newCategory,
        address: trimmedAddress,
        lat: currentMapCenter.lat,
        lng: currentMapCenter.lng,
      });
      setNewLabel('');
      setNewAddress('');
    } catch (err) {
      setPlaceError(formatUserFacingError(err, 'Unable to save destination right now.'));
    } finally {
      setAddingPlace(false);
    }
  };

  const handleRemovePlace = async (id: string) => {
    setPlaceError(null);
    try {
      await onDeleteSavedPlace(id);
    } catch (err) {
      setPlaceError(formatUserFacingError(err, 'Unable to delete destination right now.'));
    }
  };

  return (
    <div className="bg-white dark:bg-[#1F2022] text-[#1F1F1F] dark:text-[#E8EAED] divide-y divide-[#E3E8EC] dark:divide-[#3C4043] pb-24 md:pb-6">
      <header className="px-4 pt-4 pb-3">
        <h1 className="text-[19px] font-semibold tracking-[-0.01em] text-[#1F1F1F] dark:text-[#E8EAED]">
          {t(lang, 'profileTitle')}
        </h1>
      </header>

      {/* Firebase Authentication Section */}
      <section className="px-4 py-4">
        {user ? (
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName ?? 'User'}
                  referrerPolicy="no-referrer"
                  className="w-11 h-11 rounded-full border border-[#DDE5E8] dark:border-[#3C4043] object-cover shrink-0"
                />
              ) : (
                <div className="w-11 h-11 rounded-full bg-[#007B83] text-white font-semibold flex items-center justify-center text-base shrink-0">
                  {(user.displayName ?? 'C')[0]}
                </div>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2 className="text-[14px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED] truncate">
                    {user.displayName || 'Chennai Commuter'}
                  </h2>
                  {isModerator && (
                    <span className="inline-flex items-center gap-0.5 text-[#007B83] dark:text-[#56C8D0] text-[11px] font-medium shrink-0">
                      <ShieldCheck className="w-3.5 h-3.5" /> Mod
                    </span>
                  )}
                </div>
                <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6] truncate">{user.email}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              disabled={authBusy}
              className="h-9 px-3.5 rounded-full border border-[#DDE5E8] dark:border-[#3C4043] text-[12px] font-medium text-[#1F1F1F] dark:text-[#E8EAED] hover:bg-[#F2F5F7] dark:hover:bg-[#303134] inline-flex items-center gap-1.5 shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              {t(lang, 'signOut')}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-0.5">
              <h2 className="text-[14px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
                {t(lang, 'guestMode')}
              </h2>
              <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6] leading-relaxed">
                {t(lang, 'guestNote')}
              </p>
            </div>
            <button
              type="button"
              onClick={onSignInGoogle}
              disabled={authBusy}
              className="h-10 px-5 rounded-full bg-[#007B83] hover:bg-[#00636A] dark:bg-[#56C8D0] dark:hover:bg-[#3BB5BE] text-white dark:text-[#0A2225] font-medium text-[13px] inline-flex items-center gap-2 transition-colors"
            >
              <LogIn className="w-4 h-4" />
              {t(lang, 'signInGoogle')}
            </button>
          </div>
        )}
      </section>

      {/* Personal Emergency Contact */}
      <section className="px-4 py-4 space-y-3">
        <h2 className="text-[14px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
          {t(lang, 'emergencyContactTitle')}
        </h2>
        <form onSubmit={(e) => void handleSaveContact(e)} className="space-y-2.5">
          <input
            type="text"
            maxLength={80}
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
            placeholder={t(lang, 'contactName')}
            className={INPUT_CLASS}
          />
          <div className="flex items-center gap-2">
            <input
              type="tel"
              maxLength={24}
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              placeholder={t(lang, 'contactPhone')}
              className={INPUT_CLASS}
            />
            <button
              type="submit"
              className="h-10 px-4 rounded-full bg-[#1F1F1F] dark:bg-[#E8EAED] hover:opacity-90 text-white dark:text-[#1F1F1F] font-medium text-[12px] inline-flex items-center justify-center gap-1.5 shrink-0"
            >
              {contactSaved && <Check className="w-3.5 h-3.5 text-[#56C8D0] dark:text-[#007B83]" />}
              {contactSaved ? 'Saved' : t(lang, 'saveContact')}
            </button>
          </div>
          {contactError && (
            <p className="text-[12px] text-[#D93025] dark:text-[#F28B82]">{contactError}</p>
          )}
        </form>
      </section>

      {/* Saved Destinations & Set Home */}
      <section className="px-4 py-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[14px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED] flex items-center gap-1.5">
            <Bookmark className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0]" />
            {t(lang, 'savedDestinationsTitle')}
          </h2>
          <button
            type="button"
            onClick={onOpenSetHome}
            className="h-8 px-3 rounded-full bg-[#D3F0F4] dark:bg-[#1E3B3F] hover:bg-[#C2E8EE] dark:hover:bg-[#264C51] text-[#004F54] dark:text-[#8CE0E5] text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            <Home className="w-3.5 h-3.5" />
            {t(lang, 'setHomeButton')}
          </button>
        </div>

        {savedPlaces.length > 0 && (
          <div className="divide-y divide-[#E3E8EC] dark:divide-[#3C4043] border-y border-[#E3E8EC] dark:border-[#3C4043]">
            {savedPlaces.map((sp) => (
              <div key={sp.id} className="py-2.5 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onSelectSavedDestination(sp)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="text-[13px] font-medium text-[#1F1F1F] dark:text-[#E8EAED] truncate">
                    {sp.label}{' '}
                    <span className="text-[11px] font-normal text-[#007B83] dark:text-[#56C8D0] ml-1 capitalize">
                      · {sp.category}
                    </span>
                  </div>
                  <div className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6] truncate">{sp.address}</div>
                </button>
                <button
                  type="button"
                  onClick={() => void handleRemovePlace(sp.id)}
                  aria-label={`Delete ${sp.label}`}
                  className="h-8 w-8 rounded-full hover:bg-[#FCE8E6] dark:hover:bg-[#D93025]/20 text-[#5E6368] hover:text-[#D93025] flex items-center justify-center shrink-0 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={(e) => void handleCreatePlace(e)} className="space-y-2 pt-1">
          <div className="grid grid-cols-3 gap-2">
            <select
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as SavedPlaceCategory)}
              aria-label="Destination category"
              className={INPUT_CLASS}
            >
              <option value="home">Home</option>
              <option value="work">Work</option>
              <option value="campus">Campus</option>
              <option value="favorite">Favorite</option>
            </select>
            <input
              type="text"
              required
              maxLength={80}
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder={t(lang, 'placeLabel')}
              className={`col-span-2 ${INPUT_CLASS}`}
            />
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              required
              minLength={2}
              maxLength={180}
              value={newAddress}
              onChange={(e) => setNewAddress(e.target.value)}
              placeholder={t(lang, 'placeAddress')}
              className={INPUT_CLASS}
            />
            <button
              type="submit"
              disabled={addingPlace}
              className="h-10 px-4 rounded-full bg-[#007B83] hover:bg-[#00636A] text-white font-medium text-[12px] inline-flex items-center justify-center gap-1 shrink-0 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Save
            </button>
          </div>
          {placeError && (
            <p className="text-[12px] text-[#D93025] dark:text-[#F28B82]">{placeError}</p>
          )}
        </form>
      </section>

      {/* Language & Automatic Theme */}
      <section className="px-4 py-4 space-y-4">
        <div className="space-y-2">
          <h2 className="text-[13px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED] flex items-center gap-1.5">
            <Globe className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0]" />
            {t(lang, 'languageTitle')}
          </h2>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onChangeLanguage('en')}
              aria-pressed={lang === 'en'}
              className={`h-9 rounded-full text-[12px] font-medium border transition-colors ${
                lang === 'en'
                  ? 'border-[#007B83] bg-[#D3F0F4] dark:bg-[#007B83]/35 text-[#004F54] dark:text-[#8CE0E5]'
                  : 'border-[#DDE5E8] dark:border-[#3C4043] text-[#5E6368] dark:text-[#9AA0A6] hover:bg-[#F2F5F7] dark:hover:bg-[#303134]'
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => onChangeLanguage('ta')}
              aria-pressed={lang === 'ta'}
              className={`h-9 rounded-full text-[12px] font-medium border transition-colors ${
                lang === 'ta'
                  ? 'border-[#007B83] bg-[#D3F0F4] dark:bg-[#007B83]/35 text-[#004F54] dark:text-[#8CE0E5]'
                  : 'border-[#DDE5E8] dark:border-[#3C4043] text-[#5E6368] dark:text-[#9AA0A6] hover:bg-[#F2F5F7] dark:hover:bg-[#303134]'
              }`}
            >
              தமிழ் (Tamil)
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <h2 className="text-[13px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED] flex items-center gap-1.5">
            <SunMoon className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0]" />
            {t(lang, 'themeTitle')}
          </h2>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: 'auto', label: 'Auto', icon: SunMoon },
                { id: 'dark', label: t(lang, 'themeNight'), icon: Moon },
                { id: 'light', label: t(lang, 'themeDaylight'), icon: Sun },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = themePreference === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeThemePreference(opt.id)}
                  aria-pressed={active}
                  className={`h-9 rounded-full text-[12px] font-medium border inline-flex items-center justify-center gap-1 transition-colors ${
                    active
                      ? 'border-[#007B83] bg-[#D3F0F4] dark:bg-[#007B83]/35 text-[#004F54] dark:text-[#8CE0E5]'
                      : 'border-[#DDE5E8] dark:border-[#3C4043] text-[#5E6368] dark:text-[#9AA0A6] hover:bg-[#F2F5F7] dark:hover:bg-[#303134]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {opt.label}
                </button>
              );
            })}
          </div>
          {themePreference === 'auto' && (
            <p className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6]">
              Currently in {resolvedTheme === 'dark' ? 'Night' : 'Daylight'} mode based on Chennai time (IST).
            </p>
          )}
        </div>
      </section>

      {/* Offline Navigation & PWA Install */}
      <section className="px-4 py-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[13px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED] flex items-center gap-1.5">
            {isOnline ? (
              <Wifi className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0]" />
            ) : (
              <WifiOff className="w-4 h-4 text-[#E8710A]" />
            )}
            {t(lang, 'offlineTitle')}
          </h2>
          <span className="text-[12px] font-medium tabular-nums text-[#5E6368] dark:text-[#9AA0A6]">
            {cachedCount} {t(lang, 'cachedRoutesLabel')}
          </span>
        </div>
        <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6]">
          {isOnline ? t(lang, 'offlineOnline') : t(lang, 'offlineOffline')}
        </p>
        <PWAInstallButton lang={lang} />
        <p className="text-[11px] text-[#80868B] pt-2 border-t border-[#E3E8EC] dark:border-[#3C4043]">
          {t(lang, 'transitAttribution')}
        </p>
        <div className="flex flex-wrap gap-3 pt-1 text-[11.5px] font-medium text-[#007B83] dark:text-[#56C8D0]">
          <button type="button" onClick={() => setLegalTab('disclaimer')} className="hover:underline">
            Safety Disclaimer
          </button>
          <button type="button" onClick={() => setLegalTab('privacy')} className="hover:underline">
            Privacy Policy
          </button>
          <button type="button" onClick={() => setLegalTab('terms')} className="hover:underline">
            Terms
          </button>
        </div>
      </section>
      <LegalModal
        open={legalTab !== null}
        initialTab={legalTab ?? 'disclaimer'}
        onClose={() => setLegalTab(null)}
      />
    </div>
  );
};
