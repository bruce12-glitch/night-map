import type {
  CommuterRouteChoice,
  CommuterRouteRecommendation,
  RouteAccessibilityInfo,
} from '../domain/commuterRouting';
import type { Lang } from './translations';

function formatDist(metres: string, lang: Lang): string {
  const n = Number(metres);
  if (!Number.isFinite(n)) return '';
  if (n >= 1000) {
    return lang === 'ta' ? `${(n / 1000).toFixed(2)} கி.மீ` : `${(n / 1000).toFixed(2)} km`;
  }
  return lang === 'ta' ? `${Math.round(n)} மீ` : `${Math.round(n)} m`;
}

export function formatLocalizedDuration(lang: Lang, minutes: number): string {
  return lang === 'ta' ? `${minutes} நிமி` : `${minutes} min`;
}

export function getLocalizedOfflineLabel(lang: Lang): string {
  return lang === 'ta' ? '· ஆஃப்லைன்' : '· Offline';
}

export function getLocalizedRouteChoiceShortLabel(
  lang: Lang,
  choiceKey: CommuterRouteChoice,
  preferStepFree: boolean,
): string {
  if (lang === 'ta') {
    if (choiceKey === 'better_lit') return 'விளக்கு வழி';
    if (choiceKey === 'fastest') return 'விரைவு';
    return preferStepFree ? 'படியற்றது' : 'சமநிலை';
  }
  if (choiceKey === 'better_lit') return 'Better-lit';
  if (choiceKey === 'fastest') return 'Fastest';
  return preferStepFree ? 'Step-free' : 'Balanced';
}

export function getLocalizedRouteChoiceTitle(
  lang: Lang,
  choiceKey: CommuterRouteChoice,
  preferStepFree: boolean,
): string {
  if (lang === 'ta') {
    if (choiceKey === 'better_lit') return 'நல்ல வெளிச்சம் கொண்ட வழி';
    if (choiceKey === 'fastest') return 'மிக விரைவான வழி';
    return preferStepFree ? 'படியற்ற சமநிலை வழி' : 'சமநிலை வழி';
  }
  if (choiceKey === 'better_lit') return 'Better-lit route';
  if (choiceKey === 'fastest') return 'Fastest route';
  return preferStepFree ? 'Accessible balanced route' : 'Balanced route';
}

export function getLocalizedLightingLabel(
  lang: Lang,
  status: CommuterRouteRecommendation['lightingStatus'],
): string {
  if (lang === 'ta') {
    if (status === 'well_documented') return 'நல்ல தெருவிளக்கு வசதி';
    if (status === 'partially_documented') return 'பகுதி விளக்குத் தரவு';
    return 'குறைந்த விளக்குத் தரவு';
  }
  if (status === 'well_documented') return 'Well-lit streets';
  if (status === 'partially_documented') return 'Partial lighting data';
  return 'Limited lighting data';
}

export function getLocalizedAccessibilityInfo(
  lang: Lang,
  accessibility: RouteAccessibilityInfo | undefined,
  stepFreeFriendly: boolean,
): { label: string; summary: string } {
  if (lang === 'ta') {
    const status = accessibility?.status;
    if (status === 'verified_step_free') {
      return {
        label: 'படியற்ற வழி உறுதி',
        summary: 'இந்தப் பாதையில் படியற்ற நடைபாதைகள் மற்றும் சாய்தளங்கள் பதிவு செய்யப்பட்டுள்ளன.',
      };
    }
    if (status === 'likely_step_free') {
      return {
        label: 'படியற்ற பாதை சாத்தியம்',
        summary: 'பிரதான சாலை நடைபாதைகளில் படிகள் பதிவு செய்யப்படவில்லை; குறுக்குப் பகுதிகளைக் கவனிக்கவும்.',
      };
    }
    if (status === 'caution_stairs_or_barriers') {
      return {
        label: 'படிகள் / தடைகள் எச்சரிக்கை',
        summary: 'இந்தப் பாதையில் மேம்பாலப் படிகள் அல்லது சுரங்கப்பாதை தடைகள் உள்ளன.',
      };
    }
    return {
      label: stepFreeFriendly ? 'படிகள் இல்லாத பாதை' : 'அணுகல் தரவு குறைவு',
      summary: 'படியற்ற அணுகல் தரவு முழுமையாகப் பதிவு செய்யப்படவில்லை.',
    };
  }

  return {
    label: accessibility?.label ?? (stepFreeFriendly ? 'No mapped stairs' : 'Check stairs'),
    summary: accessibility?.summary ?? '',
  };
}

export function getLocalizedSupportCountsLine(
  lang: Lang,
  counts: CommuterRouteRecommendation['supportCounts'],
): string {
  const total24h = counts.open24h + counts.pharmacies;
  if (lang === 'ta') {
    return `${counts.police} காவல் · ${counts.hospitals} மருத்துவமனை · ${total24h} 24மணி / மருந்தகம்`;
  }
  return `${counts.police} Police · ${counts.hospitals} Hospitals · ${total24h} 24h / Pharmacy`;
}

export function getLocalizedWhyRecommended(
  lang: Lang,
  route: CommuterRouteRecommendation,
  preferStepFree: boolean,
): string[] {
  if (lang === 'en') {
    return route.whyRecommended;
  }

  const bullets: string[] = [];
  const distText = formatDist(route.distanceMetres, 'ta');
  const litText = formatDist(route.documentedLitMetres, 'ta');
  const acc = getLocalizedAccessibilityInfo('ta', route.accessibility, route.stepFreeFriendly);

  if (route.choiceKey === 'fastest') {
    bullets.push(`மிகக் குறைந்த நடை நேரம் (${route.durationMinutes} நிமி, ${distText}).`);
  } else if (route.choiceKey === 'better_lit') {
    bullets.push(`தெருவிளக்கு பதிவுசெய்யப்பட்ட சாலைகளுக்கு முன்னுரிமை (${litText} விளக்கு வசதி).`);
    if (route.extraMinutesVsFastest > 0) {
      bullets.push(`மிக விரைவான வழியை விட ${route.extraMinutesVsFastest} நிமி கூடுதல்.`);
    } else {
      bullets.push('விரைவான நடை நேரத்துடன் சிறந்த வெளிச்ச வசதி.');
    }
  } else {
    bullets.push(
      preferStepFree
        ? `படியற்ற அணுகல் (${acc.label}), நடை நேரம் (${route.durationMinutes} நிமி) மற்றும் அருகிலுள்ள உதவிகளுக்கு முன்னுரிமை.`
        : `நடை நேரம் (${route.durationMinutes} நிமி), படியற்ற நடைபாதை மற்றும் அருகிலுள்ள உதவிகளை சமநிலைப்படுத்துகிறது.`,
    );
  }

  if (route.supportCounts.police > 0 && route.supportCounts.nearestPoliceMetres) {
    bullets.push(
      `${route.supportCounts.police} காவல் நிலையம் அருகில் (மிக அருகில் ${formatDist(route.supportCounts.nearestPoliceMetres, 'ta')}).`,
    );
  }
  if (route.supportCounts.hospitals > 0 && route.supportCounts.nearestHospitalMetres) {
    bullets.push(
      `${route.supportCounts.hospitals} மருத்துவமனை / அவசர உதவி மையம் அருகில் (மிக அருகில் ${formatDist(route.supportCounts.nearestHospitalMetres, 'ta')}).`,
    );
  }

  const total24h = route.supportCounts.open24h + route.supportCounts.pharmacies;
  if (total24h > 0) {
    if (route.supportCounts.open24h > 0 && route.supportCounts.pharmacies > 0) {
      bullets.push(
        `பாதை ஓரத்தில் ${total24h} 24மணி / மருந்தக உதவி மையங்கள் (${route.supportCounts.open24h} 24-மணி நேரம், ${route.supportCounts.pharmacies} மருந்தகம்).`,
      );
    } else if (route.supportCounts.open24h > 0) {
      bullets.push(`பாதை ஓரத்தில் ${route.supportCounts.open24h} சரிபார்க்கப்பட்ட 24-மணி நேர இடங்கள்.`);
    } else {
      bullets.push(`பாதை ஓரத்தில் ${route.supportCounts.pharmacies} மருந்தகங்கள் உள்ளன.`);
    }
  }

  if (route.accessibility?.status === 'caution_stairs_or_barriers') {
    bullets.push(`அணுகல் குறிப்பு: ${acc.summary}`);
  } else if (
    route.accessibility?.status === 'verified_step_free' ||
    route.accessibility?.status === 'likely_step_free'
  ) {
    bullets.push(acc.summary);
  }

  if (route.advisories.length > 0) {
    bullets.push(`${route.advisories.length} வானிலை அல்லது சமூக எச்சரிக்கைகளைச் சரிபார்க்கவும்.`);
  }

  return bullets;
}
