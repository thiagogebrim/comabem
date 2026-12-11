import { accountLanguage, t, type Language } from './circuito-language';
import { consumeOAuthError, oauthAuthOptions, restoreGoogleSignIn, startGoogleSignIn } from './circuito-oauth';
import { startAppleSignIn } from './apple-sign-in';
import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type Session } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';
import { bostonQaCredentials, type BostonQaRole } from './boston-qa';
import { rankLineupVendors } from './circuito-lineup';
import { cityCenter, loadCityCatalog } from './locations';
import { dfRegion, federalDistrictCityId } from './df-regions';
import { cityCountry, type Account, type City, type Point } from './model';

export const categories = {
  food: 'Comidas e bebidas', retail: 'Lojas e expositores', crafts: 'Artesanato',
  music: 'Música ao vivo', entertainment: 'Eventos e atrações', clothing: 'Roupas', other: 'Outros',
} as const;
export type Category = keyof typeof categories;
export type VendorSubcategories = Partial<Record<Category, string[]>>;
export type OpeningCategory = Category | 'any';
export type Kind = 'market' | 'vendor';
export type AccountRole = 'vendor' | 'admin' | 'consumer';
type CancellationKind = 'market_date_canceled' | 'vendor_booking_canceled';
export type PushAlertKind = 'application_received' | 'application_approved' | 'vendor_rating' | CancellationKind | 'organizer_booking_canceled';
export type PushAlertRole = Extract<AccountRole, 'admin' | 'vendor'>;
export type OrganizerBookingRemoval = {
  kind: 'organizer_booking_canceled'; market_id: string; market_name: string; vendor_name: string;
  event_days: string[]; all_bookings: boolean;
};
type ApplicationNotificationKind = 'application_received' | 'application_approved' | 'application_rejected';
export type ApplicationAlertDate = { participation_id: string; day: string };
type ApplicationNotificationTarget = {
  kind: ApplicationNotificationKind; market_id: string; listing_id: string; vendor_id?: string;
  application_dates?: ApplicationAlertDate[] | null;
};
export type NotificationTarget = { kind: 'vendor_rating'; vendor_id: string } |
  ApplicationNotificationTarget |
  { kind: CancellationKind; market_id: string; occurrence_id: string } | OrganizerBookingRemoval;
export type AppNotification = {
  id: string; created_at: string; read: boolean;
} & ((ApplicationNotificationTarget & {
  market_name: string; vendor_name: string; listing_title: string | null;
}) | { kind: 'vendor_rating'; vendor_id: string; vendor_name: string; rating_stars: number }
  | ({ market_id: string; market_name: string; occurrence_id: string; event_day: string } & (
    { kind: 'market_date_canceled' } | { kind: 'vendor_booking_canceled'; vendor_name: string }
  )) | OrganizerBookingRemoval);
export type CircuitoAccount = Account & { language: Language };
export type AccountProfile = { role: AccountRole | null; name: string | null; phone: string | null; city?: City | null; vendor_city?: City | null };
export type Rating = { average: number | null; count: number; mine: number | null };
type ReviewComment = { id?: string; stars: number; comment: string | null; photo?: string | null; created_at: string; reported?: boolean };
type ReviewPage = { items: ReviewComment[]; more: boolean; mineHasComment: boolean; mineHasPhoto?: boolean; mineContentRemoved?: boolean };
export type Profile = {
  id: string; name: string; city: City; category: Category; description: string;
  categories?: Category[];
  subcategories?: VendorSubcategories;
  published: boolean; owned: boolean; cover: string | null; rating: Rating;
  review_ticket?: string | null; review_rejected?: boolean; can_share?: boolean;
  photos?: string[]; phone?: string; product_descriptions?: string[]; hero_photos?: string[];
  photos_deferred?: boolean;
  product_version?: string;
  instagram?: string | null;
  owner_name?: string | null;
  available_from?: string | null; available_until?: string | null;
};
export type Market = Profile & {
  address: string; lat: number | null; lng: number | null;
  can_view_openings?: boolean;
  next_day?: string; starts?: string; ends?: string; distance?: number;
  cover_deferred?: boolean;
  vendor_photo_date_id?: string | null;
  pin_lat?: number | null; pin_lng?: number | null;
  dates?: MarketDate[]; dates_through?: string; schedule?: Schedule | null;
  lineups_deferred?: boolean;
};
export type PhotoAlbum = 'hero' | 'gallery' | 'products';
export type PhotoPage = { items: { photo: string; description: string }[]; total: number };
export type MarketVendorPhoto = { id: string; name: string; photo: string };
export type MarketDate = { id: string; day: string; starts: string; ends: string; canceled: boolean; ended?: boolean; custom_selected?: boolean; lineup: Profile[] };
export type MarketDateSummary = {
  ended: boolean; canceled: boolean;
  counts: { confirmed: number; pending: number; open: number; canceled: number };
  vendors: { id: string; name: string; average: number; count: number }[];
};
export type DateRosterListing = {
  id: string; opening_id: string; category: OpeningCategory; fee_cents: number | null;
  title: string | null; fee_frequency?: string; invite_only?: boolean;
  status: 'open' | 'confirmed' | 'canceled' | 'applied'; label: string; note: string; vendor: Profile | null;
  pending_approvals: number;
};
export type VendorAppearance = { occurrence_id: string; market_id: string; market: string; day: string; starts: string; ends: string };
export type Vendor = Profile & { appearances?: VendorAppearance[] };
export type Schedule = {
  frequency?: 'weekly' | 'monthly' | 'once' | 'custom'; weekdays: number[]; month_days?: number[];
  first_day: string; last_day: string | null; starts: string; ends: string;
};
export type MarketScheduleInput = { starts: string; ends: string } & (
  { mode: 'custom'; days: string[] }
  | { mode: 'weekly'; first_day: string; last_day: string | null; weekdays: number[] }
);
export type Opening = {
  market_profile: Profile;
  distance?: number | null;
  id: string; city_id: number; occurrence_id: string; market_id: string; market: string; day: string; starts: string; ends: string;
  title: string | null; fee_frequency?: string;
  category: OpeningCategory; subcategory?: string | null; subcategories?: string[] | null; spots_remaining?: number; spots: number; confirmed: number; fee_cents: number | null; selected_dates: string[] | null;
  selected_days: string[];
  matched_day: string | null; matched_starts: string | null; matched_ends: string | null;
  state: 'open' | 'filled' | 'closed';
  removed: boolean; ended?: boolean;
  can_apply: boolean;
  application_category_mismatch?: boolean;
  application_pending: boolean;
  application_declined?: boolean;
  pending_approvals: number;
  eligible_vendor_ids: string[];
  note: string; owned: boolean; canceled: boolean; closed: boolean; recurring: boolean;
};
export type RosterTerms = {
  dates: string[]; recurring: boolean; fee: number | null; frequency: 'occurrence' | 'monthly' | 'na'; note: string;
};
export type BulkOpeningSpot = {
  category: Category; subcategories: string[]; title: string; spots: number;
  note?: string;
  schedule?: Pick<RosterTerms, 'dates' | 'recurring'>;
  pricing?: Pick<RosterTerms, 'fee' | 'frequency'>;
};
export type PrivateInvite = {
  link_type?: 'unique' | 'general'; pending_requests?: number;
  request_status?: 'applied' | 'confirmed' | 'invited' | 'declined' | 'withdrawn' | 'canceled' | null;
  id: string; market_id: string; market: string; city: City; vendor_id: string | null; vendor: string | null;
  status: 'pending' | 'accepted' | 'declined' | 'revoked' | 'expired';
  dates: Pick<MarketDate, 'id' | 'day' | 'starts' | 'ends'>[];
  cadence: Schedule | null; category: OpeningCategory; fee_cents: number | null; fee_frequency: string;
  note: string | null; expires_at: string; booking_id: string | null;
};
function rosterTermsArgs(terms: RosterTerms) {
  return { p_dates: terms.dates, p_recurring: terms.recurring, p_fee: terms.fee, p_frequency: terms.frequency, p_note: terms.note };
}
export type RecurringOpeningDate = Pick<MarketDate, 'id' | 'day' | 'starts' | 'ends'> & { unavailable: string | null };
export type Participation = {
  invite_only?: boolean;
  id: string; status: 'applied' | 'invited' | 'confirmed' | 'declined' | 'withdrawn' | 'canceled';
  opening_id: string; vendor_id: string; market_id: string; market: string; vendor: string; day: string;
  opening_title: string | null; fee_frequency?: string; category: OpeningCategory;
  vendor_profile: Profile;
  series_id: string; recurring: boolean; scope_days: string[];
  date_change: 'added' | 'updated' | null;
  date_selected?: boolean;
  starts: string; ends: string;
  note: string; decision_note: string; organizer: boolean; applicant: boolean; ended: boolean; canceled: boolean;
  contact_phone: string | null; fee_cents: number | null;
};
export type VisitFilters = { city?: City; point?: Point; radius: number; day?: string; categories?: Category[] };
export type ProfileDraft = {
  name: string; description: string; category: Category; city_id: number; phone: string; photos: string[];
  df_region_id?: number | null;
  published: boolean; address?: string; lat?: number; lng?: number; owner_name?: string; product_descriptions?: string[]; hero_photos?: string[];
  avatar?: string | null; instagram?: string | null;
  categories?: Category[];
  subcategories?: VendorSubcategories;
};
export type Dashboard = { can_view_openings: boolean; can_manage_openings: boolean; openings: Opening[]; entries: Participation[] };
export type ParticipationFilter = 'open' | 'canceled' | 'pending' | 'rejected' | 'roster';
type AgendaEvent = Pick<Participation, 'id' | 'status' | 'vendor' | 'market_id' | 'market' | 'series_id' | 'day' |
  'starts' | 'ends' | 'ended' | 'canceled'>;
type AgendaPage = { items: AgendaEvent[]; registered: boolean; more: boolean };
type PendingMarket = { market_id: string; day: string; count: number };
type OrganizerEventPage = { dates: (MarketDate & { market_id: string })[]; markets: Record<string, Market>; more: boolean };
type ListingMarket = { id: string; name: string; city_id: number };
type NearbyListings = { point: Point; radius: number };
function nearbyListingArgs(nearby?: NearbyListings, dfRegionId?: number | null) {
  if (nearby) return { p_df_region: null, p_lat: nearby.point.lat, p_lng: nearby.point.lng, p_radius: nearby.radius };
  return dfRegionId != null ? { p_df_region: dfRegionId } : {};
}
type DashboardQuery = {
  section: 'openings' | 'entries' | 'both';
  offset?: number; marketId?: string; status?: ParticipationFilter; openingId?: string;
  openingStatus?: 'open' | 'closed'; openingDay?: string; openingEnd?: string; cityId?: number;
  category?: OpeningCategory; dfRegionId?: number | null; nearby?: NearbyListings; signal?: AbortSignal;
};
type DashboardResponse = Omit<Dashboard, 'openings' | 'entries'> & {
  openings: Omit<Opening, 'market_profile'>[];
  entries: Omit<Participation, 'vendor_profile'>[];
  market_profiles: Record<string, Profile>;
  vendor_profiles: Record<string, Profile>;
};
export type ModerationProfileRef = { id: string; kind: Kind; name: string };
export type ModerationProfile = ModerationProfileRef & {
  ticket: string | null; description: string; address: string | null; owner_name: string | null;
  photos: string[] | null; hero_photos: string[] | null; avatar: string | null;
  instagram: string | null; product_descriptions: string[] | null;
};
export type ModerationReport = { id: number; reason: string; profile: ModerationProfileRef };
export type ReportAction = 'dismiss' | 'remove' | 'suspend';
export type ReviewReport = { id: number; reason: string; name: string; kind: Kind };

const backendUrl = process.env.EXPO_PUBLIC_CIRCUITO_SUPABASE_URL;
const backendKey = process.env.EXPO_PUBLIC_CIRCUITO_SUPABASE_PUBLISHABLE_KEY;
export const guestPreview = process.env.EXPO_PUBLIC_CIRCUITO_GUEST_PREVIEW === '1';
export const configured = guestPreview || Boolean(backendUrl && backendKey);
const instance = !guestPreview && backendUrl && backendKey ? createClient(backendUrl, backendKey, {
  auth: { storage: AsyncStorage, persistSession: true, ...oauthAuthOptions, autoRefreshToken: true },
}) : undefined;
type GuestSnapshot = { markets: Market[]; vendors: Record<string, Vendor | null> };
let guestData: Promise<GuestSnapshot> | undefined;

function snapshot() {
  guestData ??= fetch('/guest-preview.json', { cache: 'no-cache' }).then(async response => {
    if (!response.ok) throw new Error('preview_unavailable');
    return await response.json() as GuestSnapshot;
  }).catch(error => { guestData = undefined; throw error; });
  return guestData;
}

function distanceKm(from: Point, to: Point) {
  const radians = Math.PI / 180;
  const lat = (to.lat - from.lat) * radians;
  const lng = (to.lng - from.lng) * radians;
  const a = Math.sin(lat / 2) ** 2 + Math.cos(from.lat * radians) * Math.cos(to.lat * radians) * Math.sin(lng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, a)));
}

function vendorPreviewPhoto(vendor: Profile) {
  return vendor.published ? vendor.photos?.[0] || vendor.hero_photos?.[0] || vendor.cover : null;
}

async function findGuestMarkets(filters: VisitFilters, offset: number) {
  const { markets } = await snapshot();
  if (!filters.point && filters.city) await loadCityCatalog(cityCountry(filters.city));
  const inDf = filters.city?.id === federalDistrictCityId && !filters.point;
  const region = inDf ? dfRegion(filters.city?.dfRegionId) : undefined;
  const center = filters.point ?? (inDf ? region?.point : filters.city ? cityCenter(filters.city) : undefined);
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const selected = filters.categories ?? [];
  const matches = markets.flatMap(market => {
    if (inDf && market.city.id !== federalDistrictCityId) return [];
    const date = market.dates?.find(item => !item.canceled && item.day >= today &&
      (!filters.day || item.day === filters.day) &&
      (!selected.length || selected.some(category => market.category === category || market.categories?.includes(category) ||
        item.lineup.some(vendor => (vendor.categories ?? [vendor.category]).includes(category)))));
    if (!date) return [];
    const lat = inDf ? market.lat : market.pin_lat;
    const lng = inDf ? market.lng : market.pin_lng;
    const point = lat != null && lng != null ? { lat, lng } : undefined;
    const distance = center && point ? distanceKm(center, point) : undefined;
    if (distance != null && distance > filters.radius) return [];
    if (center && distance == null && (region || market.city.id !== filters.city?.id)) return [];
    return [{ ...market, next_day: date.day, starts: date.starts, ends: date.ends, distance,
      pin_lat: lat, pin_lng: lng,
      vendor_photo_date_id: date.lineup.some(vendorPreviewPhoto) ? date.id : null }];
  });
  return matches.sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity) || a.next_day.localeCompare(b.next_day))
    .slice(offset, offset + 30);
}
function client() {
  if (!instance) throw new Error('missing_config');
  return instance;
}
function asAccount(session: Session | null): CircuitoAccount | null {
  const user = session?.user;
  return user?.email ? { id: user.id, email: user.email, language: accountLanguage(user.user_metadata?.language) } : null;
}
async function rpc<T>(operation: string, args: Record<string, unknown> = {}, signal?: AbortSignal) {
  const request = client().rpc('circuito_' + operation, args);
  const { data, error, status } = await (signal ? request.abortSignal(signal) : request);
  if (error) {
    if (status === 0) throw new Error('network_unavailable');
    if (status >= 500) throw new Error('service_unavailable');
    throw error;
  }
  return data as T;
}
function isMissingRpc(failure: unknown) {
  return !!failure && typeof failure === 'object' && 'code' in failure && failure.code === 'PGRST202';
}
let discoveryAvailable = true;

function sameStringList(left: string[] = [], right: string[] = []) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export const bostonQaEnabled = Platform.OS === 'web' && process.env.EXPO_PUBLIC_CIRCUITO_BOSTON_QA === '1' &&
  /^http:\/\/(localhost|127\.0\.0\.1):56321\/?$/.test(backendUrl ?? '');

async function notificationRpc<T>(operation: string, args: Record<string, unknown>, signal?: AbortSignal) {
  const legacy = { ...args, p_include_ratings: true };
  const cancellations = { ...legacy, p_include_cancellations: true };
  try { return await rpc<T>(operation, { ...cancellations, p_include_rejections: true }, signal); }
  catch (failure) {
    if (!isMissingRpc(failure)) throw failure;
  }
  try { return await rpc<T>(operation, cancellations, signal); }
  catch (failure) {
    if (!isMissingRpc(failure)) throw failure;
    return rpc<T>(operation, legacy, signal);
  }
}

export const api = {
  notificationCount(signal: AbortSignal) { return notificationRpc<number>('notification_count', {}, signal); },
  notifications(before: string | null, signal: AbortSignal) {
    return notificationRpc<AppNotification[]>('notifications', { p_before: before }, signal);
  },
  readNotification(id: string, signal?: AbortSignal) {
    return notificationRpc<void>('read_notification', { p_id: id }, signal);
  },
  clearNotifications(signal: AbortSignal) {
    return rpc<void>('clear_notifications', {}, signal);
  },
  pushAlertPreferences(device: string, recipient: string, role: PushAlertRole, signal?: AbortSignal) {
    return rpc<PushAlertKind[]>('push_alert_preferences', { p_device: device, p_recipient: recipient, p_role: role }, signal);
  },
  configurePushAlerts(device: string, recipient: string, role: PushAlertRole, language: Language,
    kinds: PushAlertKind[] | null, token: string | null) {
    return rpc<void>('configure_push_alerts', {
      p_device: device, p_recipient: recipient, p_role: role, p_language: language, p_kinds: kinds, p_token: token,
    });
  },
  unregisterPushAlerts(device: string, recipient: string) {
    return rpc<void>('unregister_rating_push', { p_device: device, p_recipient: recipient });
  },
  openNotificationPush(id: string) { return rpc<NotificationTarget | null>('open_notification_push', { p_id: id }); },
  consumeOAuthError,
  async signInMethods(signal: AbortSignal) {
    if (!backendUrl || !backendKey) throw new Error('missing_config');
    const response = await fetch(backendUrl.replace(/\/+$/, '') + '/auth/v1/settings', { headers: { apikey: backendKey }, signal });
    if (!response.ok) throw new Error('sign_in_methods_unavailable');
    const { external } = await response.json();
    if (!external || typeof external.email !== 'boolean') throw new Error('sign_in_methods_unavailable');
    return { email: external.email, google: external.google === true, apple: external.apple === true };
  },
  signInWithGoogle() { return startGoogleSignIn(client().auth); },
  signInWithApple() { return startAppleSignIn(client()); },
  async signInWithEmail(email: string, password: string) {
    const { error } = await client().auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw error;
  },
  async signInToBostonQa(role: BostonQaRole) {
    if (!bostonQaEnabled || !bostonQaCredentials) throw new Error('account_unavailable');
    await api.signInWithEmail(bostonQaCredentials.emails[role], bostonQaCredentials.password);
  },
  cancelSeries(series: string, vendor: string) { return rpc<void>('cancel_series', {p_series:series,p_vendor:vendor}); },
  saveDefaultCity(city?: City) {
    const args = { p_city: city?.id ?? null };
    return rpc<AccountProfile>('save_default_city', { ...args, p_df_region: city?.dfRegionId ?? null }).catch(failure => {
      if (!isMissingRpc(failure) || city?.dfRegionId != null) throw failure;
      return rpc<AccountProfile>('save_default_city', args);
    });
  },
  accountProfile(signal?: AbortSignal) { return rpc<AccountProfile>('account_profile', {}, signal); },
  async clearSession() { await client().auth.signOut({ scope: 'local' }); },
  saveAccountProfile(role: AccountRole, name: string, phone: string, city?: City) {
    const args = { p_role: role, p_name: name, p_phone: phone, p_city: city?.id ?? null };
    return rpc<AccountProfile>('save_account_profile', { ...args, p_df_region: city?.dfRegionId ?? null }).catch(failure => {
      if (!isMissingRpc(failure) || city?.dfRegionId != null) throw failure;
      return rpc<AccountProfile>('save_account_profile', args);
    });
  },
  async saveAccountLanguage(language: Language) {
    const { error } = await client().auth.updateUser({ data: { language } });
    if (error) throw error;
  },
  subscribe(callback: (account: CircuitoAccount | null) => void, onGoogleError: (error: unknown) => void) {
    if (!instance || guestPreview) { callback(null); return () => {}; }
    const { data } = instance.auth.onAuthStateChange((_event, session) => callback(asAccount(session)));
    const app = Platform.OS === 'web' ? undefined : AppState.addEventListener('change', state => {
      if (state === 'active') void instance.auth.startAutoRefresh();
      else void instance.auth.stopAutoRefresh();
    });
    let listening = true;
    void restoreGoogleSignIn(instance.auth).catch(error => { if (listening) onGoogleError(error); });
    return () => {
      listening = false;
      data.subscription.unsubscribe();
      app?.remove();
    };
  },
  async signOut() { const { error } = await client().auth.signOut(); if (error) throw error; },
  async deleteAccount() {
    const { error } = await client().functions.invoke('delete-account', { body: { confirm: true } });
    if (error) throw error;
    await client().auth.signOut({ scope: 'local' });
  },
  async markets(filters: VisitFilters, offset = 0, signal?: AbortSignal) {
    if (guestPreview) return findGuestMarkets(filters, offset);
    const inDf = filters.city?.id === federalDistrictCityId && !filters.point;
    const point = inDf ? dfRegion(filters.city?.dfRegionId)?.point : filters.point;
    const args = { p_city: filters.city?.id ?? null, p_lat: point?.lat ?? null,
      p_lng: point?.lng ?? null, p_radius: filters.radius, p_day: filters.day || null,
      p_offset: offset };
    if (discoveryAvailable) {
      try {
        return await rpc<Market[]>('discovery_markets', {
          ...args, p_city_only: inDf, p_categories: filters.categories ?? null,
        }, signal);
      } catch (failure) {
        if (!isMissingRpc(failure)) throw failure;
        discoveryAvailable = false;
      }
    }
    if (inDf) return rpc<Market[]>('markets_for_city', { ...args, p_categories: filters.categories ?? null }, signal);
    return filters.categories && filters.categories.length > 1
      ? rpc<Market[]>('markets_by_categories', { ...args, p_categories: filters.categories }, signal)
      : rpc<Market[]>('markets', { ...args, p_category: filters.categories?.[0] ?? null }, signal);
  },
  marketCovers(ids: string[], signal: AbortSignal) {
    return rpc<Record<string, string | null>>('market_covers', { p_ids: ids }, signal);
  },
  async marketBannerPhotos(ids: string[], signal: AbortSignal) {
    try {
      return await rpc<Record<string, string | null>>('market_banner_photos', { p_ids: ids }, signal);
    } catch (failure) {
      if (!isMissingRpc(failure)) throw failure;
      return {};
    }
  },
  async marketVendorPhotos(marketId: string, dateId: string, signal?: AbortSignal): Promise<MarketVendorPhoto[]> {
    if (!guestPreview) return rpc<MarketVendorPhoto[]>('market_vendor_photos', { p_date: dateId }, signal);
    const { markets } = await snapshot();
    const date = markets.find(market => market.id === marketId)?.dates?.find(item => item.id === dateId && !item.canceled);
    return rankLineupVendors(date?.lineup ?? []).flatMap(vendor => {
      const photo = vendorPreviewPhoto(vendor);
      return photo ? [{ id: vendor.id, name: vendor.name, photo }] : [];
    }).slice(0, 6);
  },
  async market(id: string, signal?: AbortSignal) {
    if (guestPreview) return (await snapshot()).markets.find(market => market.id === id) ?? null;
    return rpc<Market | null>('market', { p_id: id }, signal);
  },
  async marketPage(id: string, signal?: AbortSignal, headerOnly = false): Promise<Market | null> {
    if (!guestPreview) {
      try { return await rpc<Market | null>('market_page', { p_id: id, p_header_only: headerOnly }, signal); }
      catch (failure) { if (!isMissingRpc(failure)) throw failure; }
    }
    return api.market(id, signal);
  },
  marketLineup(dateId: string, offset: number, signal?: AbortSignal) {
    return rpc<{ items: Profile[]; more: boolean }>('market_lineup', { p_date: dateId, p_offset: offset }, signal);
  },
  async marketManagement(id: string, signal?: AbortSignal, edit = false) {
    try {
      return await rpc<Market | null>('market_management', { p_id: id, p_edit: edit }, signal);
    } catch (failure) {
      if (!isMissingRpc(failure)) throw failure;
      return rpc<Market | null>('market', { p_id: id }, signal);
    }
  },
  marketSummaryDates(marketId: string, signal?: AbortSignal) {
    return rpc<MarketDate[]>('market_summary_dates', { p_market: marketId }, signal);
  },
  marketDateSummary(dateId: string, signal?: AbortSignal) {
    return rpc<MarketDateSummary>('market_date_summary', { p_date: dateId }, signal);
  },
  async dateRoster(id: string, signal?: AbortSignal, overview = false) {
    const filters = { p_date: id };
    if (overview) {
      try { return await rpc<DateRosterListing[]>('date_roster_overview', filters, signal); }
      catch (failure) { if (!isMissingRpc(failure)) throw failure; }
    }
    return rpc<DateRosterListing[]>('date_roster', filters, signal);
  },
  async vendor(id: string, signal?: AbortSignal) {
    if (guestPreview) return (await snapshot()).vendors[id] ?? null;
    return rpc<Vendor | null>('vendor', { p_id: id }, signal);
  },
  async vendorPage(id: string, signal?: AbortSignal): Promise<Vendor | null> {
    if (!guestPreview) {
      try { return await rpc<Vendor | null>('vendor_page', { p_id: id }, signal); }
      catch (failure) { if (!isMissingRpc(failure)) throw failure; }
    }
    return api.vendor(id, signal);
  },
  profilePhotos(kind: Kind, id: string, album: PhotoAlbum, offset: number, signal?: AbortSignal) {
    return rpc<PhotoPage>('profile_photos', { p_kind: kind, p_id: id, p_album: album, p_offset: offset }, signal);
  },
  async mine(signal?: AbortSignal) {
    try { return await rpc<{ markets: Market[]; vendors: Vendor[] }>('profile_cards', {}, signal); }
    catch (failure) {
      if (!isMissingRpc(failure)) throw failure;
      return rpc<{ markets: Market[]; vendors: Vendor[] }>('mine', {}, signal);
    }
  },
  async organizerPending(signal?: AbortSignal) {
    try { return await rpc<PendingMarket[]>('organizer_pending', {}, signal); }
    catch (failure) { if (!isMissingRpc(failure)) throw failure; return null; }
  },
  async organizerEvents(offset: number, limit: number, signal?: AbortSignal) {
    try {
      const page = await rpc<OrganizerEventPage>('organizer_events', { p_offset: offset, p_limit: limit }, signal);
      return { items: page.dates.map(date => ({ market: page.markets[date.market_id], date })), more: page.more };
    } catch (failure) { if (!isMissingRpc(failure)) throw failure; return null; }
  },
  async organizerApprovals(marketId: string, day: string, category: OpeningCategory | undefined, offset: number, signal?: AbortSignal) {
    try {
      return await rpc<{ items: Participation[]; more: boolean }>('organizer_approvals',
        { p_market: marketId, p_day: day, p_category: category ?? null, p_offset: offset }, signal);
    } catch (failure) { if (!isMissingRpc(failure)) throw failure; return null; }
  },
  async vendorAgenda(status: 'roster' | 'canceled' | undefined, offset: number, limit: number, signal?: AbortSignal): Promise<AgendaPage> {
    try {
      return await rpc<AgendaPage>('vendor_agenda', { p_status: status ?? null, p_offset: offset, p_limit: limit }, signal);
    } catch (failure) {
      if (!isMissingRpc(failure)) throw failure;
      const result = await api.dashboard({ section: 'entries', status, signal });
      const events = result.entries.filter(entry => entry.status === 'confirmed' || entry.status === 'canceled')
        .sort((a, b) => a.day.localeCompare(b.day) || a.starts.localeCompare(b.starts));
      return { registered: result.can_view_openings, items: events.slice(offset, offset + limit), more: events.length > offset + limit };
    }
  },
  registerMarket(values: ProfileDraft, dates: MarketScheduleInput) {
    return rpc<string>('register_market', { p_data: values, p_dates: dates });
  },
  async saveProfile(kind: Kind, id: string | null, values: ProfileDraft, initial?: Profile) {
    if (id && initial) {
      const { avatar, photos, hero_photos, product_descriptions, ...details } = values;
      const originalHero = initial.hero_photos ?? (kind === 'market' ? initial.photos : undefined);
      const changes = {
        ...details,
        ...(avatar === initial.cover ? {} : { avatar }),
        ...(sameStringList(photos, initial.photos) ? {} : { photos }),
        ...(sameStringList(hero_photos, originalHero) ? {} : { hero_photos }),
        ...(sameStringList(product_descriptions, initial.product_descriptions) ? {} : { product_descriptions }),
      };
      try { return await rpc<string>('update_profile', { p_kind: kind, p_id: id, p_data: changes }); }
      catch (failure) { if (!isMissingRpc(failure)) throw failure; }
    }
    return rpc<string>('save_profile', { p_kind: kind, p_id: id, p_data: values });
  },
  deleteVendor(id: string) { return rpc<void>('delete_vendor', { p_id: id }); },
  async saveProducts(original: Profile, photos: string[], descriptions: string[]) {
    const aligned = photos.map((_, index) => descriptions[index] ?? '');
    if (original.product_version) {
      const existing = new Map(original.photos?.map((photo, index) => [photo, index + 1]));
      const added: string[] = [];
      const positions = photos.map(photo => {
        const index = existing.get(photo);
        if (index !== undefined) return index;
        added.push(photo);
        return -added.length;
      });
      try {
        return await rpc<void>('update_products', { p_id: original.id, p_version: original.product_version,
          p_positions: positions, p_added: added, p_descriptions: aligned });
      } catch (failure) { if (!isMissingRpc(failure)) throw failure; }
    }
    return rpc<void>('save_products', { p_id: original.id, p_photos: photos, p_descriptions: aligned });
  },
  deleteMarket(id: string) { return rpc<void>('delete_market', { p_id: id }); },
  cancelVendorDate(date: string, vendor: string) {
    return rpc<void>('cancel_vendor_date', { p_date: date, p_vendor: vendor });
  },
  saveMarketSchedule(market: string, values: MarketScheduleInput) {
    if (values.mode === 'weekly') {
      return rpc<void>('save_schedule', { p_market: market, p_days: values.weekdays,
        p_first: values.first_day, p_last: values.last_day, p_start: values.starts, p_end: values.ends });
    }
    return rpc<void>('save_custom_schedule', { p_market: market, p_days: values.days, p_start: values.starts, p_end: values.ends });
  },
  saveDate(market: string, id: string | null, date: MarketDate | { day: string; starts: string; ends: string }, cancel = false) {
    return rpc<string>('save_date', { p_market: market, p_id: id, p_day: date.day,
      p_start: date.starts, p_end: date.ends, p_cancel: cancel });
  },
  registerInvitedVendor(values: ProfileDraft, invitation: string, token: string | undefined, request: string) {
    return rpc<string>('register_invited_vendor', { p_data: values, p_invitation: invitation, p_token: token ?? null, p_request: request });
  },
  inviteRegistrationOutcome(vendor: string) {
    return rpc<string | null>('invite_registration_outcome', { p_vendor: vendor });
  },
  publishOpeningSpots(market: string, requestId: string, terms: RosterTerms, spots: BulkOpeningSpot[]) {
    return rpc<string[]>('publish_opening_spots', {
      p_market: market, p_request: requestId, ...rosterTermsArgs(terms), p_spots: spots,
    });
  },
  createPrivateInviteLink(market: string, requestId: string, terms: RosterTerms, token: string, linkType: 'unique' | 'general' = 'unique') {
    return rpc<string>('create_invite_link', { p_market: market, p_request: requestId, ...rosterTermsArgs(terms),
      p_category: 'any', p_token: token, p_link_type: linkType });
  },
  privateInvites(market: string | null, signal?: AbortSignal) {
    return rpc<PrivateInvite[]>('private_invites', { p_market: market }, signal);
  },
  privateInvite(token: string, signal?: AbortSignal) {
    return rpc<PrivateInvite | null>('private_invite', { p_token: token }, signal);
  },
  decidePrivateInvite(id: string, action: 'accept' | 'decline' | 'revoke', vendor?: string, token?: string) {
    return rpc<string | null>('decide_private_invite', { p_id: id, p_token: token ?? null, p_action: action, p_vendor: vendor ?? null });
  },
  saveOpening(date: string, id: string | null, title: string, category: OpeningCategory, fee: number | null, note: string, closed: boolean,
    recurring: boolean, dates: string[] | null, frequency: string) {
    return rpc<string>('save_titled_opening', { p_date: date, p_id: id, p_title: title, p_category: category,
      p_fee: fee, p_note: note, p_closed: closed, p_recurring: recurring, p_dates: dates, p_frequency: frequency });
  },
  removeMarketVendor(date: string, vendor: string, all: boolean) {
    return rpc<void>('remove_market_vendor', { p_date: date, p_vendor: vendor, p_all: all });
  },
  async dashboard({ section, offset = 0, marketId, status, openingId, openingStatus = 'open',
    openingDay, openingEnd, cityId, category, dfRegionId, nearby, signal }: DashboardQuery): Promise<Dashboard> {
    const filters = { p_offset: offset, p_market: marketId ?? null,
      p_entry_status: status ?? null, p_opening: openingId ?? null, p_opening_status: openingStatus,
      p_opening_day: openingDay || null, p_opening_end: openingEnd || null, p_city: cityId ?? null };
    try {
      const { openings, entries, market_profiles, vendor_profiles, ...permissions } =
        await rpc<DashboardResponse>('participation_dashboard', { ...filters, p_category: category ?? null, p_section: section,
          ...nearbyListingArgs(nearby, dfRegionId) }, signal);
      return {
        ...permissions,
        openings: openings.map(item => ({ ...item, market_profile: market_profiles[item.market_id] })),
        entries: entries.map(item => ({ ...item, vendor_profile: vendor_profiles[item.vendor_id] })),
      };
    } catch (failure) {
      if (!isMissingRpc(failure) || dfRegionId != null) throw failure;
      if (nearby) throw new Error('nearby_listings_unavailable');
      // Support an app rollout while an older backend still serves the previous RPCs.
      return rpc<Dashboard>(category ? 'category_dashboard' : 'dashboard',
        { ...filters, ...(category ? { p_category: category } : {}) }, signal);
    }
  },
  async listingMarkets(signal?: AbortSignal, cityId?: number, dfRegionId?: number | null, nearby?: NearbyListings): Promise<ListingMarket[]> {
    try { return await rpc<ListingMarket[]>('listing_market_options', { p_city: cityId ?? null,
      ...nearbyListingArgs(nearby, dfRegionId) }, signal); }
    catch (failure) {
      if (!isMissingRpc(failure) || dfRegionId != null) throw failure;
      if (nearby) throw new Error('nearby_listings_unavailable');
      const options = await rpc<ListingMarket[]>('listing_markets', {}, signal);
      return cityId == null ? options : options.filter(item => item.city_id === cityId);
    }
  },
  setOpeningState(id: string, action: 'open' | 'close' | 'remove') {
    return rpc<void>('set_opening_state', { p_id: id, p_action: action });
  },
  recurringOpeningDates(opening: string, vendor: string, signal: AbortSignal) {
    return rpc<RecurringOpeningDate[]>('recurring_opening_dates', { p_opening: opening, p_vendor: vendor }, signal);
  },
  sendRecurringApplication(opening: string, vendor: string, dates: string[], note: string) {
    return rpc<void>('send_recurring_application', { p_opening: opening, p_vendor: vendor, p_dates: dates, p_note: note });
  },
  send(openings: string[], vendor: string, invite: boolean, note: string) {
    return rpc<void>('participation_send', { p_openings: openings, p_vendor: vendor, p_invite: invite, p_note: note });
  },
  decide(id: string, action: 'confirm' | 'decline' | 'withdraw', note: string) {
    return rpc<void>('participation_decide', { p_id: id, p_action: action, p_note: note });
  },
  rate(kind: Kind, id: string, stars: number, comment: string, photo: string | null) {
    return rpc<void>('rate', { p_kind: kind, p_target: id, p_stars: stars, p_comment: comment,
      ...(photo !== null ? { p_photo: photo } : {}) });
  },
  async reviewComments(kind: Kind, id: string, offset: number, signal?: AbortSignal): Promise<ReviewPage> {
    if (guestPreview) return { items: [], more: false, mineHasComment: false };
    const args = { p_kind: kind, p_target: id, p_offset: offset };
    try { return await rpc<ReviewPage>('review_comments', { ...args, p_include_photos: true }, signal); }
    catch (failure) {
      if (!isMissingRpc(failure)) throw failure;
      return rpc<ReviewPage>('review_comments', args, signal);
    }
  },
  reportReview(kind: Kind, id: string, reason: string) {
    return rpc<void>(`report_${kind}_review`, { p_review: id, p_reason: reason });
  },
  async reviewReports(signal: AbortSignal) {
    async function load(kind: Kind): Promise<ReviewReport[]> {
      try {
        const rows = await rpc<({ id: number; reason: string; vendor_name?: string; market_name?: string })[]>(`${kind}_review_reports`, {}, signal);
        return rows.map(row => ({ id: row.id, reason: row.reason, kind, name: row.vendor_name ?? row.market_name ?? '' }));
      } catch (failure) {
        if (!isMissingRpc(failure)) throw failure;
        return [];
      }
    }
    const [vendor, market] = await Promise.all([load('vendor'), load('market')]);
    return [...vendor, ...market];
  },
  reviewReport(kind: Kind, id: number, signal: AbortSignal) {
    return rpc<{ comment: string | null; photo: string | null; stars: number }>(`${kind}_review_report`, { p_id: id }, signal);
  },
  resolveReviewReport(kind: Kind, id: number, action: 'dismiss' | 'remove') {
    return rpc<void>(`resolve_${kind}_review_report`, { p_id: id, p_action: action });
  },
  report(kind: Kind, id: string, reason: string) {
    return rpc<void>('report', { p_kind: kind, p_target: id, p_reason: reason });
  },
  isModerator(signal?: AbortSignal) { return rpc<boolean>('is_moderator', {}, signal); },
  moderationQueue(signal?: AbortSignal) { return rpc<{ profiles: ModerationProfileRef[]; reports: ModerationReport[] }>('moderation_queue', {}, signal); },
  moderationProfile(profile: ModerationProfileRef, signal?: AbortSignal) {
    return rpc<ModerationProfile>('moderation_profile', { p_kind: profile.kind, p_id: profile.id }, signal);
  },
  reviewProfile(profile: ModerationProfile, approve: boolean) {
    return rpc<void>('review_profile', { p_kind: profile.kind, p_id: profile.id, p_ticket: profile.ticket, p_approve: approve });
  },
  resolveReport(id: number, action: ReportAction) {
    return rpc<void>('resolve_report', { p_id: id, p_action: action });
  },
  blockProfile(kind: Kind, id: string) { return rpc<void>('block_profile', { p_kind: kind, p_id: id }); },
  blockedProfiles(signal?: AbortSignal) { return rpc<ModerationProfileRef[]>('blocked_profiles', {}, signal); },
  unblockProfile(id: string) { return rpc<void>('unblock_profile', { p_id: id }); },
};

export function openingCategoryMismatchMessage(category: Category) {
  return t('Esta vaga exige a categoria {0}. Nenhum dos seus negócios publicados tem essa categoria.', t(categories[category]));
}

export function errorMessage(error: unknown) {
  const details = typeof error === 'object' && error ? error as { message?: string; code?: string; details?: string } : {};
  if (details.message === 'opening_category_mismatch' && details.details && Object.hasOwn(categories, details.details)) {
    return t('O negócio selecionado precisa ter a categoria {0} para se inscrever nesta vaga.', t(categories[details.details as Category]));
  }
  const messages: Record<string, string> = {
    google_web_only: 'Abra a versão web do ComaBem para entrar com Google.',
    google_sign_in_canceled: 'O acesso com Google foi cancelado. Você pode tentar novamente.',
    google_sign_in_failed: 'Não foi possível entrar com Google. Tente novamente.',
    apple_sign_in_canceled: 'O acesso com Apple foi cancelado.',
    apple_sign_in_failed: 'Não foi possível entrar com Apple. Tente novamente.',
    apple_sign_in_unavailable: 'O acesso com Apple não está disponível neste aparelho.',
    provider_disabled: 'O acesso com Google ainda precisa ser ativado.',
    'Unsupported provider: provider is not enabled': 'O acesso com Google ainda precisa ser ativado.',
    invalid_credentials: 'Confira o e-mail e a senha.',
    network_unavailable: 'Não foi possível conectar. Verifique sua conexão e tente novamente.',
    service_unavailable: 'O serviço está temporariamente indisponível. Tente novamente.',
    email_provider_disabled: 'O acesso com e-mail não está disponível.',
    sign_in_methods_unavailable: 'Não foi possível verificar as opções de login.',
    missing_config: 'A conexão com o ComaBem ainda precisa ser configurada.',
    nearby_listings_unavailable: 'A busca de vagas por localização ainda não está disponível. Escolha uma cidade.',
    preview_unavailable: 'Não foi possível carregar a prévia pública.',
    account_unavailable: 'Entre com um e-mail verificado.',
    account_suspended: 'Esta conta foi suspensa. Consulte o suporte do ComaBem.',
    moderator_required: 'O acesso à moderação é restrito.',
    moderation_changed: 'A publicação ou denúncia já mudou. Atualize a lista.',
    content_not_allowed: 'Revise o título e a observação. Esse conteúdo não pode ser publicado.',
    role_required: 'Troque para o perfil que permite esta ação no seletor de perfil.',
    profile_unavailable: 'Este cadastro está indisponível.',
    gallery_changed: 'As fotos foram alteradas. Reabra o editor e tente novamente.',
    private_invite_vendor_unavailable: 'Seu negócio não está disponível em todas as datas do convite.',
    private_invite_unavailable: 'Este convite expirou ou não está mais disponível.',
    batch_request_changed: 'Os dados mudaram. Revise a publicação e tente novamente.',
    duplicate_opening_pair: 'Essa categoria e subcategoria já estão no lote. Edite a quantidade na linha existente.',
    invalid_opening_spot_categories: 'Escolha uma categoria e subcategorias válidas para cada vaga.',
    invalid_opening_row: 'Selecione categoria e subcategoria e informe entre 1 e 200 vagas por linha.',
    invalid_schedule: 'Confira as datas, os dias da semana e os horários.',
    date_has_openings: 'Esta data tem vagas. Para mudar o dia, cancele a data e crie outra.',
    opening_unavailable: 'Uma das vagas selecionadas não está disponível para este expositor.',
    opening_category_mismatch: 'A categoria do negócio selecionado não atende ao requisito da vaga.',
    opening_state_unavailable: 'Esta vaga já foi preenchida ou não pode mais ser alterada.',
    opening_scope_locked: 'As datas da vaga não podem ser alteradas enquanto houver inscrições, convites ou confirmações ativos.',
    legacy_opening_has_participants: 'Esta vaga antiga tem várias vagas e participações ativas. Crie uma nova vaga para oferecer várias datas a um expositor.',
    single_store_opening: 'Cada nova vaga é para um expositor.',
    invalid_opening_dates: 'Selecione datas disponíveis no calendário desta feira.',
    opening_date_canceled: 'Data da feira cancelada',
    opening_date_ended: 'O horário da feira para esta data já terminou. Escolha outra data.',
    invalid_opening_title: 'Informe um título de 2 a 100 caracteres para a vaga.',
    recurring_store_unavailable: 'O expositor precisa estar disponível em todas as datas da vaga recorrente.',
    invalid_opening: 'Revise as informações da vaga e tente novamente.',
    opening_full: 'Todas as vagas foram preenchidas ou a nova quantidade é menor que a já confirmada.',
    invalid_selection: 'Selecione até 30 vagas diferentes.',
    participation_exists: 'Já existe uma participação para este expositor em uma das vagas.',
    vendor_already_booked: 'Este negócio já está confirmado em outra feira no mesmo horário.',
    participation_unavailable: 'Esta participação já foi alterada ou não permite essa ação.',
    invalid_rating: 'Escolha entre 1 e 5 estrelas.',
    own_rating: 'Você não pode avaliar o próprio cadastro.',
    rating_exists: 'Você já avaliou este perfil.',
    invalid_review_comment: 'O comentário pode ter até 600 caracteres.',
    invalid_review_photo: 'Não foi possível preparar a foto da avaliação. Escolha outra imagem.',
    invalid_review_report_reason: 'Informe um motivo de 5 a 600 caracteres.',
    review_unavailable: 'Esta avaliação não está mais disponível para denúncia.',
    invalid_vendor_subcategories: 'Use até 12 subcategorias de até 40 caracteres por categoria.',
    invalid_photos: 'Escolha até três fotos válidas.',
    invalid_instagram: 'Informe um nome de usuário válido do Instagram.',
    invalid_owner_name: 'Informe o nome do responsável pela loja.',
    invalid_account_name: 'Informe seu nome.',
    invalid_phone: 'Informe um telefone válido com código de área.',
    invalid_vendor_categories: 'Selecione pelo menos uma categoria válida para o seu negócio.',
    '23505': 'Já existe uma data para esta feira nesse dia.',
    '57014': 'O servidor demorou para responder. Tente novamente.',
    otp_expired: 'Código inválido ou expirado. Solicite outro código.',
    over_email_send_rate_limit: 'Aguarde um momento antes de pedir outro código.',
  };
  return t(messages[details.message ?? ''] ?? messages[details.code ?? ''] ?? 'Não foi possível concluir. Confira os dados e tente novamente.');
}
