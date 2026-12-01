import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, FunctionsHttpError, type Session } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';
import type {
  Account, BusinessProfile, BusinessRating, City, Cursor, Filters, Kind, Listing, Profile, ServiceCard, ReportReason, ReportTarget, SaveListing,
} from './model';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const testPreviewSignIn = process.env.EXPO_PUBLIC_EVENTOS_TEST_SIGN_IN === '1';
export const missingConfig = !url || !key;
export const localInbox = Platform.OS === 'web' && /^http:\/\/(127\.0\.0\.1|localhost):54321\/?$/.test(url ?? '')
  ? 'http://127.0.0.1:54324/' : undefined;
export const publicLinks = { deleteAccount: process.env.EXPO_PUBLIC_DELETE_ACCOUNT_URL };
const supabase = url && key ? createClient(url, key, {
  auth: {
    storage: AsyncStorage,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
}) : null;

function client() {
  if (!supabase) throw new Error('missing_config');
  return supabase;
}
function account(session: Session | null): Account | null {
  return session?.user?.email ? { id: session.user.id, email: session.user.email } : null;
}
async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client().rpc(name, args);
  if (error) throw error;
  return data as T;
}

function nearbyArgs(filters: Filters) {
  return {
    p_category: filters.category ?? null, p_subcategory: filters.subcategory ?? null,
    p_city_ids: (filters.cities ?? []).map(city => city.id), p_states: filters.states ?? [],
    p_radius_km: filters.radiusKm ?? 0,
  };
}

export const api = {
  subscribe(callback: (account: Account | null) => void) {
    if (!supabase) {
      callback(null);
      return () => {};
    }
    const { data } = supabase.auth.onAuthStateChange((_event, session) => callback(account(session)));
    const subscription = Platform.OS === 'web' ? null : AppState.addEventListener('change', state => {
      if (state === 'active') void supabase.auth.startAutoRefresh();
      else void supabase.auth.stopAutoRefresh();
    });
    return () => { data.subscription.unsubscribe(); subscription?.remove(); };
  },
  async sendCode(email: string) {
    const { error } = await client().auth.signInWithOtp({ email });
    if (error) throw error;
  },
  async verifyCode(email: string, token: string): Promise<Account> {
    const { data, error } = await client().auth.verifyOtp({ email, token, type: 'email' });
    if (error) throw error;
    const verified = account(data.session);
    if (!verified) throw new Error('account_unavailable');
    return verified;
  },
  async signOut() {
    const { error } = await client().auth.signOut();
    if (error) throw error;
  },
  async deleteAccount() {
    const { error } = await client().functions.invoke('delete-account', { method: 'POST', body: { confirm: true } });
    if (error instanceof FunctionsHttpError) {
      const payload = await error.context.json().catch(() => null);
      throw new Error(payload?.error ?? 'deletion_failed');
    }
    if (error) throw error;
    await client().auth.signOut({ scope: 'local' });
  },
  async browse(kind: Kind, filters: Filters, cursor?: Cursor) {
    return rpc<Listing[]>('browse_nearby_listings', {
      p_kind: kind, ...nearbyArgs(filters),
      p_before: cursor?.createdAt ?? null, p_before_id: cursor?.id ?? null,
    });
  },
  async activeListingCounts(filters: Filters) {
    return rpc<Record<Kind, number>>('active_listing_counts', nearbyArgs(filters));
  },
  async listing(id: string) {
    return rpc<Listing | null>('listing_detail', { p_id: id });
  },
  async mine(cursor?: Cursor) {
    return rpc<Listing[]>('my_listings', { p_before: cursor?.createdAt ?? null, p_before_id: cursor?.id ?? null });
  },
  async cities(state: string) {
    const { data, error } = await client().from('municipalities').select('id,name,state').eq('state', state).order('name');
    if (error) throw error;
    return data as City[];
  },
  async profiles() {
    return rpc<Profile[]>('my_profiles');
  },
  async serviceRating(id: string) {
    return rpc<BusinessRating | null>('listing_service_rating', { p_id: id });
  },
  async rateService(id: string, stars: number) {
    return rpc<BusinessRating>('rate_listing_service', { p_id: id, p_stars: stars });
  },
  async rateBusiness(id: string, stars: number) {
    return rpc<BusinessRating>('rate_business', { p_id: id, p_stars: stars });
  },
  async businessProfile(id: string) {
    return rpc<BusinessProfile | null>('business_profile', { p_id: id });
  },
  async businessProfilePhotos(id: string) {
    return rpc<string[]>('business_profile_photos', { p_id: id });
  },
  async profilePhotos(id: string) {
    return rpc<string[]>('profile_photos', { p_id: id });
  },
  async importInstagramProfile(username: string) {
    const { data, error } = await client().functions.invoke<{ image?: string; name?: string; biography?: string }>('instagram-avatar', { body: { username } });
    if (error instanceof FunctionsHttpError) {
      const payload = await error.context.json().catch(() => null);
      throw new Error(payload?.error ?? 'instagram_profile_unavailable');
    }
    if (error || !data || !(data.image || data.name || data.biography)) throw new Error('instagram_profile_unavailable');
    return data;
  },
  async serviceCardPhotos(id: string, mediaId: string) {
    return rpc<string[]>('service_card_photos', { p_id: id, p_media_id: mediaId });
  },
  async saveBusinessService(id: string, service: ServiceCard, photos: string[], index: number | null, original?: ServiceCard) {
    return rpc<Profile>('save_service_card_with_photos', {
      p_id: id, p_index: index, p_original: original ?? null, p_service: service, p_photos: photos,
    });
  },
  async removeBusinessService(id: string, index: number | null, service: Pick<ServiceCard, 'kind' | 'name'>) {
    return rpc<Profile>('remove_business_service', { p_id: id, p_index: index, p_service: service });
  },
  async saveProfile(input: Omit<Profile, 'id' | 'photoCount'> & { id?: string; photos: string[] }) {
    if (!input.instagram && !input.photos.length && !input.avatar) throw new Error('profile_media_required');
    return rpc<Profile>('save_business_profile_cards', {
      p_id: input.id ?? null, p_kind: input.kind, p_name: input.name, p_phone: input.phone,
      p_instagram: input.instagram, p_category: input.category, p_subcategory: input.subcategory ?? null,
      p_city_ids: input.cities.map(city => city.id), p_location_city: input.location?.cityId ?? null,
      p_address: input.location?.address ?? '', p_lat: input.location?.point?.lat ?? null,
      p_lng: input.location?.point?.lng ?? null, p_photos: input.photos,
      p_avatar: input.avatar ?? null, p_avatar_source: input.avatarSource ?? null,
      p_services: input.services ?? [], p_contact_email: input.contactEmail ?? null,
      p_service_intent: input.serviceIntent ?? null, p_requested_services: input.requestedServices ?? [],
      p_biography: input.biography ?? null, p_service_cards: input.serviceCards ?? [],
    });
  },
  async deleteProfile(id: string) {
    return rpc<void>('delete_profile', { p_id: id });
  },
  async photos(id: string) {
    return rpc<string[]>('listing_photos', { p_id: id });
  },
  async save(input: SaveListing) {
    return rpc<Listing>('save_rated_service_listing', {
      p_id: input.id ?? null, p_business_id: input.businessId, p_kind: input.kind, p_category: input.category, p_title: input.title,
      p_description: input.description, p_subcategory: input.subcategory,
      p_start_date: input.startDate, p_end_date: input.endDate, p_cities: input.cities.map(city => city.id),
      p_phone: input.phone, p_accept_rules: input.acceptRules,
      p_instagram: input.instagram, p_location_city: input.location?.cityId ?? null, p_address: input.location?.address ?? '',
      p_lat: input.location?.point?.lat ?? null, p_lng: input.location?.point?.lng ?? null, p_photos: input.photos,
      p_price_cents: input.priceCents, p_price_rate: input.priceRate, p_service_id: input.serviceId ?? null,
    });
  },
  async close(id: string) {
    return rpc<void>('close_listing', { p_id: id });
  },
  async contact(id: string) {
    return rpc<string>('contact_listing', { p_id: id });
  },
  async report(id: string, target: ReportTarget, reason: ReportReason) {
    return rpc<void>('report_listing', { p_id: id, p_target: target, p_reason: reason });
  },
  async block(id: string) {
    return rpc<void>('block_advertiser', { p_id: id });
  },
};


