import { defaultMarketRadius, loadLanguagePreference, saveLanguagePreference, setLanguage, t, useLanguage, type Language } from './src/circuito-language';
import { DefaultCityContext, useDiscoveryLocationPreference, useProfileLocationPreference } from './src/circuito-preferences';
import { PageScrollContext } from './src/discovery-covers';
import { randomUUID } from 'expo-crypto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { BulkOpeningWizard, InviteDetails, PrivateInviteEditor, PrivateInvites } from './src/circuito-roster-tools';
import { InviteScanner } from './src/circuito-invite-scanner';
import { inviteToken, rememberInviteLink, restoreInviteLink, type InviteReference } from './src/roster-invite-links';
import { BookingRemovalDetails, NotificationBell, NotificationInbox, PushAlertSettings, useNotificationCount } from './src/circuito-notifications';
import { disconnectPushAlerts, observeNotificationPush, notificationPushAvailable } from './src/rating-push';
import HeaderBackdrop from './src/header-backdrop';
import { MapScrollView } from './src/map-gestures';
import { BlurTargetView, BlurView, type BlurViewProps } from 'expo-blur';
import { StatusBar } from 'expo-status-bar';
import { nativeApplicationVersion, nativeBuildVersion } from 'expo-application';
import Constants, { ExecutionEnvironment } from 'expo-constants';

import { Activity, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef, type ReactElement, type ReactNode } from 'react';

import { ActivityIndicator, BackHandler, Image, Keyboard, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, type TextInput, View } from 'react-native';
import Animated, {
  cubicBezier, Easing, Extrapolation, interpolate, ReduceMotion, useAnimatedReaction, useAnimatedScrollHandler, useAnimatedStyle,
  useDerivedValue, useReducedMotion, useSharedValue, withTiming, type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { api, bostonQaEnabled, configured, errorMessage, guestPreview, type AccountRole, type AppNotification, type CircuitoAccount, type Kind, type Market, type MarketDate, type NotificationTarget, type Opening, type OpeningCategory, type OrganizerBookingRemoval, type PrivateInvite, type Profile, type VisitFilters } from './src/circuito-api';
import { AppleSignInButton } from './src/apple-sign-in';
import { bostonQaCredentials, type BostonQaRole } from './src/boston-qa';
import { AccountSafety } from './src/circuito-moderation';

import { OrganizerUpcoming, RoleDashboard, VendorUpcoming, type DashboardSection } from './src/circuito-dashboard';

import { Explore, EntityDetail, ExistingProfileEditor, MyBusinesses, MyMarkets, ProfileEditor, ScheduleEditor, VendorAgenda, VendorConfiguration, type AgendaSelection, type ManageMarket, type RosterFilter, type RosterSection } from './src/circuito-markets';

import { useDiscoveryLocation, type LocationPreference } from './src/circuito-discovery-location';
import { cityForLocality } from './src/circuito-geocoding';
import { loadCityCatalog } from './src/locations';

import { ApplicationSent, ListingApplicationForm, OpeningEditor, ParticipationHub, type ApplicationDecisionAlert, type ApplicationReceipt } from './src/circuito-participation';

import { DiscoveryLocationField, NetworkState, openUrl, Panel, PhoneField, useResource, type RenderPage } from './src/circuito-ui';

import { cityCountry, cityLabel, normalizeCircuitoPhone, validPoint, type City } from './src/model';
import { clearRegistrationDraft } from './src/registration-draft';

import { Button, color, Empty, ErrorText, Field, Icon, layout, SectionHeading, Sheet, styles as ui, useCompactLayout, type IconName } from './src/ui';

type Tab = 'dashboard' | 'explore' | 'markets' | 'account' | 'calendar' | 'ads';
type RosterPage = { type: 'roster'; kind: 'market'; id: string; section: RosterSection; filter?: RosterFilter };
type ProfilePublicationPage = { type: 'profilePublication'; kind: Kind; id: string; city: City; invite?: InviteReference };
type Navigation = { tab: Tab; stacks: Partial<Record<Tab, Page[]>> };

type Page =

  | { type: 'detail'; kind: Kind; id: string; dateId?: string; initialTab?: 'dates' | 'reviews' }

  | RosterPage

  | { type: 'profile'; kind: Kind; profile?: Profile; profileId?: string; invite?: InviteReference }
  | { type: 'alertSetup'; role: 'vendor' | 'admin'; token?: string }
  | { type: 'bulkOpenings'; market: Market; date: MarketDate; dates: MarketDate[]; initialCategory?: OpeningCategory }
  | { type: 'createInvite'; market: Market; date: MarketDate; dates: MarketDate[] }
  | { type: 'privateInvites'; marketId?: string }
  | { type: 'inviteScanner' }
  | { type: 'inviteDetails'; token?: string; invite?: PrivateInvite }
  | ProfilePublicationPage
  | { type: 'vendorConfiguration'; id: string }

  | { type: 'schedule' | 'date'; market: Market; date?: MarketDate }

  | { type: 'opening'; date: Pick<MarketDate, 'id' | 'day'>; marketId: string; marketName: string; marketCity?: City; opening?: Opening; specificDateOnly?: boolean; initialCategory?: OpeningCategory }

  | { type: 'participations'; marketId?: string; section: 'openings' | 'entries'; listingId?: string; listingDay?: string;
    decisionAlert?: ApplicationDecisionAlert; initialPending?: boolean }
  | { type: 'listingApplication'; opening: Opening }
  | { type: 'applicationReceipt'; receipt: ApplicationReceipt }
  | { type: 'bookingRemoval'; notice: OrganizerBookingRemoval }
  | { type: 'businesses' | 'language' | 'notifications' | 'pushAlerts' };

const tabs: { id: Tab; label: string; icon: IconName; role?: AccountRole }[] = [
  { id: 'dashboard', label: 'Painel', icon: 'view-dashboard-outline' },
  { id: 'explore', label: 'Feiras', icon: 'map-marker-radius-outline' },
  { id: 'ads', label: 'Anúncios', icon: 'bullhorn-outline', role: 'vendor' },
  { id: 'calendar', label: 'Agenda', icon: 'calendar-month-outline', role: 'vendor' },
  { id: 'markets', label: 'Minhas feiras', icon: 'storefront-outline', role: 'admin' },
  { id: 'account', label: 'Conta', icon: 'account-circle-outline' },
];
const homeTab: Record<AccountRole, Tab> = { admin: 'dashboard', vendor: 'dashboard', consumer: 'explore' };
const languages = [
  { id: 'pt-BR', label: 'Português (Brasil)' },
  { id: 'en', label: 'English' },
] as const;
const setupStorageKey = (id: string) => 'comabem.onboarding-alerts.' + id;
const invitedRegistrationKey = (id: string) => 'comabem.invited-registration.' + id;
type SavedInvitedRegistration = { reference: InviteReference; publication?: { id: string; city: City } };
const navBottom = 10;
const headerMinHeight = 57;
const headerFadeHeight = 30;
const headerScrollThreshold = 12;
const headerBackSize = Platform.OS === 'android' ? 48 : 44;
const headerEasing = Easing.bezier(0.77, 0, 0.175, 1);
const tabTitles: Record<Tab, string> = {
  dashboard: 'Meu painel', explore: 'Feiras próximas', ads: 'Anúncios', calendar: 'Agenda', markets: 'Minhas feiras', account: 'Minha conta',
};

const roles: { id: AccountRole; label: string; description: string; icon: IconName }[] = [

  { id: 'vendor', label: 'Expositor', description: 'Cadastre lojas e inscreva seus negócios nas vagas das feiras.', icon: 'storefront-outline' },

  { id: 'admin', label: 'Organizador de feira', description: 'Cadastre feiras, publique vagas e administre o elenco.', icon: 'calendar-check-outline' },

  { id: 'consumer', label: 'Consumidor', description: 'Explore feiras e conheça os expositores.', icon: 'map-marker-radius-outline' },

];

function currentPageTitle(tab: Tab, page: Page | undefined, role: AccountRole | null | undefined): string {
  if (!page) return t(tabTitles[tab]);
  switch (page.type) {
    case 'detail': return page.kind === 'market' ? t('Feira') : t('Perfil do expositor');
    case 'roster':
      return { overview: t('Gerenciar feira'), summary: t('Resumo'), dates: t('Gerenciar datas'), exhibitors: t('Expositores') }[page.section];
    case 'profile':
      if (page.profile || page.profileId) return t('Editar perfil');
      return t(page.kind === 'market' ? 'Cadastrar feira' : 'Cadastrar expositor');
    case 'profilePublication': return t(page.kind === 'market' ? 'Feira' : 'Perfil do expositor');
    case 'vendorConfiguration': return t('Configurar expositor');
    case 'schedule': return t('Agenda da feira');
    case 'date': return page.date ? t('Editar data da feira') : t('Nova data da feira');
    case 'opening': return page.opening ? t('Editar anúncio') : t('Criar anúncio');
    case 'participations': return page.listingId ? t('Vaga') : page.section === 'openings' || role === 'vendor' ? t('Anúncios') : t('Expositores');
    case 'listingApplication': return t('Inscrever negócio');
    case 'applicationReceipt': return t('Inscrição enviada');
    case 'businesses': return t('Meus negócios');
    case 'language': return t('Idioma');
    case 'notifications': return t('Notificações');
    case 'bookingRemoval': return t(page.notice.all_bookings ? 'Todas as próximas participações removidas' : 'Participação removida pelo organizador');
    case 'alertSetup': return t('Configurar alertas');
    case 'bulkOpenings': return t('Criar anúncios');
    case 'createInvite': return t('Convidar expositor');
    case 'privateInvites': return t(page.marketId ? 'Convites enviados' : 'Convites de feiras');
    case 'inviteScanner': return t('Escanear convite');
    case 'inviteDetails': return t('Convite de feira');
    case 'pushAlerts': return t('Configurar alertas');
  }
}

function isEditingPage(page?: Page) {
  return page?.type === 'profile' || page?.type === 'schedule' || page?.type === 'date'
    || page?.type === 'opening' || page?.type === 'listingApplication'
    || page?.type === 'bulkOpenings' || page?.type === 'createInvite' || page?.type === 'alertSetup';
}

function initialNavigation(): Navigation {
  if (!configured || Platform.OS !== 'web' || typeof window === 'undefined') return { tab: 'explore', stacks: {} };
  const params = new URLSearchParams(window.location.search);
  const kind = params.get('profile');
  const id = params.get('id');
  const setup = params.get('setup');
  const page: Page | undefined = (kind === 'market' || kind === 'vendor') && id && /^[0-9a-f-]{36}$/i.test(id)
    ? { type: 'detail', kind, id }
    : setup === 'market' || setup === 'vendor' ? { type: 'profile', kind: setup } : undefined;
  const tab = tabs.find(item => item.id === params.get('tab'))?.id ?? (page?.type === 'profile' ? 'dashboard' : 'explore');
  return { tab, stacks: page ? { [tab]: [page] } : {} };
}

function navigationUrl(navigation: Navigation) {
  const url = new URL(window.location.href);
  const page = navigation.stacks[navigation.tab]?.at(-1);
  ['profile', 'id', 'setup', 'tab'].forEach(key => url.searchParams.delete(key));
  if (navigation.tab !== 'explore') url.searchParams.set('tab', navigation.tab);
  if (page?.type === 'detail') {
    url.searchParams.set('profile', page.kind);
    url.searchParams.set('id', page.id);
  }
  if (page?.type === 'profile' && !page.profile && !page.profileId) url.searchParams.set('setup', page.kind);
  return url;
}

type HistoryEntry = { session: string; index: number; previous?: number };
type NavigationUpdate = Navigation | ((current: Navigation) => Navigation);

function useAppNavigation(scope?: string) {
  const [navigation, setState] = useState(initialNavigation);
  const current = useRef(navigation);
  const entry = useRef<HistoryEntry | undefined>(undefined);
  const nextIndex = useRef(0);
  const scoped = useRef(scope);
  const routes = useRef(new Map<number, { navigation: Navigation; scope?: string }>());
  const web = Platform.OS === 'web' && typeof window !== 'undefined';

  const setNavigation = useCallback((update: NavigationUpdate, mode: 'replace' | 'push' = 'replace') => {
    const next = typeof update === 'function' ? update(current.current) : update;
    if (next === current.current) return;
    current.current = next;
    if (web && entry.current) {
      const previous = entry.current;
      const state = mode === 'push'
        ? { session: previous.session, index: ++nextIndex.current, previous: previous.index } : previous;
      routes.current.set(state.index, { navigation: next, scope: scoped.current });
      if (routes.current.size > 100) {
        const oldest = routes.current.keys().next().value;
        if (oldest !== undefined) routes.current.delete(oldest);
      }
      entry.current = state;
      window.history[mode === 'push' ? 'pushState' : 'replaceState']({ comabem: state }, '', navigationUrl(next));
    }
    setState(next);
  }, [web]);

  useLayoutEffect(() => {
    scoped.current = scope;
    if (!web) return;
    entry.current ??= { session: Math.random().toString(36).slice(2), index: 0 };
    routes.current.set(entry.current.index, { navigation: current.current, scope });
    window.history.replaceState({ comabem: entry.current }, '', navigationUrl(current.current));

    function restore(event: PopStateEvent) {
      const target: HistoryEntry | undefined = event.state?.comabem;
      const currentEntry = entry.current;
      if (!currentEntry) return;
      const saved = target?.session === currentEntry.session ? routes.current.get(target.index) : undefined;
      if (target && saved && saved.scope === scoped.current) {
        current.current = saved.navigation;
        entry.current = target;
      } else {
        current.current = initialNavigation();
        entry.current = { session: currentEntry.session, index: ++nextIndex.current };
        routes.current.set(nextIndex.current, { navigation: current.current, scope: scoped.current });
        window.history.replaceState({ comabem: entry.current }, '', navigationUrl(current.current));
      }
      setState(current.current);
    }
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [scope, web]);

  const back = useCallback(() => {
    const { tab, stacks } = current.current;
    const stack = stacks[tab];
    if (!stack?.length) return;
    const pages = stack.slice(0, -1);
    const previous = entry.current?.previous;
    const saved = previous === undefined ? undefined : routes.current.get(previous);
    const previousPages = saved?.navigation.stacks[tab] ?? [];
    if (web && saved && saved.scope === scoped.current && saved.navigation.tab === tab
      && previousPages.length === pages.length && pages.every((page, index) => previousPages[index] === page)) {
      window.history.back();
      return;
    }
    setNavigation({ tab, stacks: { ...stacks, [tab]: pages } });
  }, [setNavigation, web]);

  return { navigation, setNavigation, back };
}

function AccountVersion() {
  const useNativeVersion = Platform.OS !== 'web' && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;
  const config = Constants.expoConfig;
  const configuredVersion = Platform.OS === 'ios' ? config?.ios?.version ?? config?.version : config?.version;
  const version = (useNativeVersion ? nativeApplicationVersion : null) ?? configuredVersion;
  const build = useNativeVersion ? nativeBuildVersion : null;
  if (!version) return null;
  return <Text testID="account-version" style={[ui.small, { textAlign: 'center' }]}>
    {build ? t('Versão {0} (build {1})', version, build) : t('Versão {0}', version)}
  </Text>;
}

export default function App() {

  return <SafeAreaProvider><ComaBem /></SafeAreaProvider>;

}

function ComaBem() {

  const language = useLanguage();
  const compact = useCompactLayout();

  const [account, setAccount] = useState<CircuitoAccount | null>(null);

  const [ready, setReady] = useState(false);
  const [hasLanguagePreference, setHasLanguagePreference] = useState<boolean>();
  const [savingLanguage, setSavingLanguage] = useState<Language>();

  const [marketDates, setMarketDates] = useState<Record<string, { id?: string; day?: string }>>({});
  const [agendaSelection, setAgendaSelection] = useState<AgendaSelection>({ status: 'roster' });
  const [dashboardSection, setDashboardSection] = useState<DashboardSection>('profiles');

  const [modal, setModal] = useState<'login' | 'delete' | 'role'>();

  const [role, setRole] = useState<AccountRole | null>();
  const historyScope = account ? account.id + '/' + (role ?? '') : undefined;
  const { navigation, setNavigation, back } = useAppNavigation(historyScope);

  const [roleError, setRoleError] = useState('');

  const [roleAttempt, setRoleAttempt] = useState(0);

  const [defaultCity, setDefaultCity] = useState<City>();
  const [filters, setFilters] = useState<VisitFilters>(() => ({ radius: defaultMarketRadius() }));

  const [revision, setRevision] = useState(0);

  const [notice, setNotice] = useState('');
  const [loginError, setLoginError] = useState('');

  const navBackdrop = useRef<ComponentRef<typeof View>>(null);
  const [navHeight, setNavHeight] = useState(62);
  const headerProgress = useSharedValue(0);
  const activeScrollReset = useRef<(() => void) | undefined>(undefined);
  const registerScrollReset = useCallback((reset: () => void) => {
    activeScrollReset.current = reset;
    return () => {
      if (activeScrollReset.current === reset) activeScrollReset.current = undefined;
    };
  }, []);

  const accountId = useRef<string | undefined>(undefined);
  const activeInviteToken = useRef<string | undefined>(undefined);

  const { tab, stacks } = navigation;
  const stack = stacks[tab] ?? [];
  const page = stack.at(-1);
  const editingProfile = page?.type === 'profile';
  const applyingToListing = page?.type === 'listingApplication';
  const showingPublication = page?.type === 'profilePublication';

  const needsRole = !!account && !role;
  const showHeader = configured && ready && !needsRole;
  const showNavigation = showHeader && !isEditingPage(page) && !showingPublication;
  const [androidKeyboardVisible, setAndroidKeyboardVisible] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', () => setAndroidKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setAndroidKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const hasDashboard = role === 'admin' || role === 'vendor';
  const notificationScope = showHeader && hasDashboard && account ? `${account.id}/${role}` : undefined;
  const notifications = useNotificationCount(notificationScope, revision);

  const profileLocation = useProfileLocationPreference(account?.id);
  const preferredLocation = profileLocation.preference;
  const locationKey = JSON.stringify([account?.id, preferredLocation?.mode,
    preferredLocation?.mode === 'gps' ? preferredLocation.point : preferredLocation?.mode === 'manual' ? defaultCity : undefined]);
  const discoveryPreference = useDiscoveryLocationPreference(account?.id);
  const locationReady = profileLocation.ready && discoveryPreference.ready;
  const discoveryActive = showHeader && !page && !modal && (tab === 'explore' || (tab === 'ads' && role === 'vendor'));
  const discovery = useDiscoveryLocation(locationReady && discoveryActive, defaultCity, {
    preference: discoveryPreference.preference ?? preferredLocation, selectionKey: locationKey, remember: discoveryPreference.remember,
  });
  const location = { ...discovery, waitingForLocation: discovery.waitingForLocation || (discoveryActive && !locationReady) };
  const marketFilters = useMemo(() => ({ ...filters, city: location.city, point: location.point }),
    [filters, location.city, location.point]);

  useEffect(() => {
    let active = true;
    void loadLanguagePreference().then(saved => {
      if (!active) return;
      if (saved) {
        setLanguage(saved);
        setFilters(current => ({ ...current, radius: defaultMarketRadius(saved) }));
      }
      setHasLanguagePreference(saved !== null);
    });
    return () => { active = false; };
  }, []);

  async function chooseLanguage(next: Language) {
    if (savingLanguage || (hasLanguagePreference && next === language)) return;
    setSavingLanguage(next);
    const saved = await saveLanguagePreference(next).then(() => true, () => false);
    setLanguage(next);
    if (!hasLanguagePreference) setFilters(current => ({ ...current, radius: defaultMarketRadius(next) }));
    setHasLanguagePreference(true);
    setNotice(saved ? '' : t('Não foi possível salvar o idioma neste dispositivo.'));
    setSavingLanguage(undefined);
  }

  const showLoginError = useCallback((message: string) => {
    setLoginError(message);
    setNavigation({ tab: 'account', stacks: {} });
    setModal('login');
  }, [setNavigation]);

  const handleAccount = useCallback((current: CircuitoAccount | null) => {

    if (accountId.current !== current?.id) {

      const previousAccount = accountId.current;
      accountId.current = current?.id;

      setRole(undefined);
      setMarketDates({});
      setAgendaSelection({ status: 'roster' });
      setDashboardSection('profiles');
      setDefaultCity(undefined);
      setFilters({ radius: defaultMarketRadius() });

      setRoleError('');

      if (!current || previousAccount) setNavigation({ tab: 'explore', stacks: {} });

      setRevision(value => value + 1);

    }

    setAccount(current);

    setReady(true);
    const message = api.consumeOAuthError();
    if (message && !current) showLoginError(t(message));

  }, [setNavigation, showLoginError]);

  useEffect(() => {
    if (!hasLanguagePreference) return;
    return api.subscribe(handleAccount, failure => showLoginError(errorMessage(failure)));
  }, [hasLanguagePreference, handleAccount, showLoginError]);

  useEffect(() => {
    if (Platform.OS === 'web') document.documentElement.lang = language;
  }, [language]);

  const signedInId = account?.id;

  useEffect(() => {

    if (!signedInId) return;

    const controller = new AbortController();

    Promise.all([
      api.accountProfile(controller.signal),
      AsyncStorage.getItem(setupStorageKey(signedInId)).catch(() => null),
      AsyncStorage.getItem(invitedRegistrationKey(signedInId)).catch(() => null),
    ]).then(([value, setup, invited]) => {
      if (controller.signal.aborted) return;
      const activeRole = value.name && value.phone ? value.role : null;
      setRole(activeRole);
      setDefaultCity(value.city ?? value.vendor_city ?? undefined);
      if (!value.city && activeRole === 'vendor' && value.vendor_city === undefined) {
        // Older servers supply only the saved city in the account response.
        void api.mine(controller.signal).then(profiles => {
          if (!controller.signal.aborted && profiles.vendors[0]) {
            const city = profiles.vendors[0].city;
            setDefaultCity(current => current ?? city);
          }
        }).catch(() => {});
      }
      if (activeRole && activeRole !== 'consumer' && setup === activeRole) {
        setNavigation(current => ({ tab: homeTab[activeRole], stacks: {
          ...current.stacks, [homeTab[activeRole]]: [{ type: 'alertSetup', role: activeRole, token: activeInviteToken.current }],
        } }));
      } else if (activeRole === 'vendor' && invited) {
        try {
          const { reference, publication } = JSON.parse(invited) as SavedInvitedRegistration;
          const next: Page = publication ? { type: 'profilePublication', kind: 'vendor', ...publication, invite: reference }
            : { type: 'profile', kind: 'vendor', invite: reference };
          setNavigation({ tab: 'dashboard', stacks: { dashboard: [next] } });
        } catch { void AsyncStorage.removeItem(invitedRegistrationKey(signedInId)).catch(() => {}); }
      } else if (activeRole) setNavigation(current => {
        if (current.stacks[current.tab]?.length) return current;
        const tab = homeTab[activeRole];
        const token = activeInviteToken.current;
        return token ? { tab, stacks: { [tab]: [{ type: 'inviteDetails', token }] } } : { ...current, tab };
      });
    })

      .catch(async failure => {
        if (controller.signal.aborted) return;
        const message = failure && typeof failure === 'object' && 'message' in failure ? String(failure.message) : '';
        const code = failure && typeof failure === 'object' && 'code' in failure ? String(failure.code) : '';
        if (message === 'account_unavailable' || code === 'PGRST301' || code === 'PGRST303') {
          await api.clearSession();
          if (accountId.current === signedInId) {
            setAccount(null);
            setRole(undefined);
            setNavigation({ tab: 'account', stacks: {} });
            setRoleError('');
            setNotice(t('Sua sessão expirou. Entre novamente com seu e-mail.'));
          }
          return;
        }
        setRoleError(errorMessage(failure));
      });

    return () => controller.abort();

  }, [setNavigation, signedInId, roleAttempt]);

  const setStack = useCallback((update: (pages: Page[]) => Page[], mode: 'replace' | 'push' = 'replace') => {
    setNavigation(current => {
      const pages = current.stacks[current.tab] ?? [];
      const next = update(pages);
      return next === pages ? current : { ...current, stacks: { ...current.stacks, [current.tab]: next } };
    }, mode);
  }, [setNavigation]);
  const scrollToTop = useCallback(() => activeScrollReset.current?.(), []);
  const finishProfilePublication = useCallback((publication: ProfilePublicationPage) => {
    const { id, kind } = publication;
    const destination: Page = kind === 'market'
      ? { type: 'roster', kind, id, section: 'overview' }
      : { type: 'detail', kind, id };
    setStack(pages => pages.at(-1) === publication ? [...pages.slice(0, -1), destination] : pages);
  }, [setStack]);

  useEffect(() => {

    if (!stack.length || editingProfile || applyingToListing) return;

    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!showingPublication) back();
      return true;
    });

    return () => listener.remove();

  }, [back, stack.length, editingProfile, applyingToListing, showingPublication]);

  const push = useCallback((next: Page) => {
    setNotice('');
    setStack(pages => {
      if (next.type === 'detail') {
        const previous = pages.findLastIndex(screen => screen.type === 'detail' && screen.kind === next.kind
          && screen.id === next.id && screen.dateId === next.dateId && screen.initialTab === next.initialTab);
        if (previous >= 0) return pages.slice(0, previous + 1);
      }
      return [...pages, next];
    }, 'push');
  }, [setStack]);

  const openInviteLink = useCallback((token: string) => {
    if (activeInviteToken.current !== token) {
      activeInviteToken.current = token;
      void rememberInviteLink(token);
    }
    setNavigation(current => {
      const pages = current.stacks[current.tab] ?? [];
      const top = pages.at(-1);
      if ((top?.type === 'alertSetup' || top?.type === 'inviteDetails') && top.token === token) return current;
      const next: Page = top?.type === 'alertSetup' ? { ...top, token } : { type: 'inviteDetails', token };
      const replace = top?.type === 'alertSetup' || top?.type === 'inviteDetails' || top?.type === 'inviteScanner';
      return { ...current, stacks: { ...current.stacks, [current.tab]: replace ? [...pages.slice(0, -1), next] : [...pages, next] } };
    });
  }, [setNavigation]);

  useEffect(() => {
    let active = true;
    function show(token: string) {
      if (active) openInviteLink(token);
    }
    if (Platform.OS === 'web') {
      const token = inviteToken(window.location.href, /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname) ? window.location.origin : undefined);
      if (token) {
        const clean = new URL(window.location.href);
        clean.pathname = '/';
        window.history.replaceState(window.history.state, '', clean);
        show(token);
      } else void restoreInviteLink().then(restored => { if (restored) show(restored); });
      return () => { active = false; };
    }
    const subscription = Linking.addEventListener('url', ({ url }) => {
      const token = inviteToken(url);
      if (token) show(token);
    });
    void Linking.getInitialURL().then(async url => {
      const token = (url && inviteToken(url)) || await restoreInviteLink();
      if (token) show(token);
    }).catch(() => {});
    return () => { active = false; subscription.remove(); };
  }, [openInviteLink]);

  const pushAlertRole = role === 'vendor' || role === 'admin' ? role : undefined;
  const pushAlertRecipient = notificationPushAvailable && ready && pushAlertRole ? account?.id : undefined;
  const refreshNotifications = notifications.refresh;
  const showRoster = useCallback((id: string, dateId?: string, filter?: RosterFilter) => {
    if (dateId) setMarketDates(current => ({ ...current, [id]: { id: dateId } }));
    push({ type: 'roster', kind: 'market', id, section: 'exhibitors', filter });
  }, [push]);

  const openNotificationTarget = useCallback((item: NotificationTarget) => {
    refreshNotifications();
    if (item.kind === 'application_received') {
      push({ type: 'participations', marketId: item.market_id, section: 'entries', listingId: item.listing_id,
        decisionAlert: item.application_dates?.length
          ? { status: 'pending', vendorId: item.vendor_id, dates: item.application_dates }
          : undefined });
    } else if (item.kind === 'application_approved' || item.kind === 'application_rejected') {
      push({ type: 'participations', marketId: item.market_id, section: 'entries', listingId: item.listing_id,
        decisionAlert: { status: item.kind === 'application_approved' ? 'confirmed' : 'declined',
          vendorId: item.vendor_id, dates: item.application_dates ?? undefined } });
    } else if (item.kind === 'vendor_rating') {
      push({ type: 'detail', kind: 'vendor', id: item.vendor_id, initialTab: 'reviews' });
    } else if (item.kind === 'market_date_canceled') {
      push({ type: 'detail', kind: 'market', id: item.market_id, dateId: item.occurrence_id, initialTab: 'dates' });
    } else if (item.kind === 'vendor_booking_canceled') {
      showRoster(item.market_id, item.occurrence_id, { status: 'canceled' });
    } else if (item.kind === 'organizer_booking_canceled') {
      push({ type: 'bookingRemoval', notice: item });
    } else {
      push({ type: 'detail', kind: 'market', id: item.market_id });
    }
  }, [push, refreshNotifications, showRoster]);

  const openInboxNotification = useCallback((item: AppNotification) => {
    openNotificationTarget(item);
    if (!item.read) void api.readNotification(item.id).then(refreshNotifications).catch(() => {});
  }, [openNotificationTarget, refreshNotifications]);

  useEffect(() => {
    if (!pushAlertRecipient || !pushAlertRole) return;
    let active = true;
    const stop = observeNotificationPush(pushAlertRecipient, pushAlertRole, language, id => {
      void api.openNotificationPush(id).then(target => {
        if (active && accountId.current === pushAlertRecipient && target) openNotificationTarget(target);
      }).catch(() => {
        if (active) setNotice(t('Abra Notificações para ver este alerta.'));
      });
    }, refreshNotifications);
    return () => { active = false; stop(); };
  }, [pushAlertRecipient, pushAlertRole, language, openNotificationTarget, refreshNotifications]);

  const open = useCallback((kind: Kind, id: string) => push({ type: 'detail', kind, id }), [push]);

  function openMarketManager(id: string) {
    push({ type: 'roster', kind: 'market', id, section: 'overview' });
  }

  const marketCardActions = {
    manage: openMarketManager,
    add: () => push({ type: 'profile', kind: 'market' }),
  };
  const vendorCardActions = {
    configure: (id: string) => push({ type: 'vendorConfiguration', id }),
    add: () => push({ type: 'profile', kind: 'vendor' }),
  };

  function updateRoster(filter: RosterFilter) {
    setStack(pages => {
      const active = pages.at(-1);
      return active?.type === 'roster' ? [...pages.slice(0, -1), { ...active, filter }] : pages;
    });
  }

  const manageMarket: ManageMarket = (action, market, date, specificDateOnly, initialCategory) => {
    if (action === 'opening' && date) push({ type: 'opening', date, marketId: market.id, marketName: market.name, marketCity: market.city, specificDateOnly, initialCategory });
    else if (action !== 'opening') push({ type: action, market, date });
  };

  function changeTab(next: Tab) {
    setNotice('');
    setNavigation(current => current.tab === next && !current.stacks[next]?.length
      ? current : { tab: next, stacks: { ...current.stacks, [next]: [] } }, 'push');
  }

  function openBooking(marketId: string, listingId: string, listingDay: string) {
    push({ type: 'participations', marketId, listingId, listingDay, section: 'entries' });
  }

  function changed() { setRevision(value => value + 1); }

  function saved(message: string) { changed(); back(); setNotice(message); }

  function login() { setLoginError(''); setModal('login'); }
  function switchRole() { setModal('role'); }

  function roleSelected(value: AccountRole, city?: City, vendorCity?: City, firstSetup = false) {
    setDefaultCity(city ?? vendorCity);

    setRole(value);
    setMarketDates({});
    setAgendaSelection({ status: 'roster' });
    setDashboardSection('profiles');

    setModal(undefined);
    setNotice('');
    const target = homeTab[value];
    const token = activeInviteToken.current;
    const registration: Page[] = firstSetup && value !== 'consumer'
      ? [{ type: 'alertSetup', role: value, token }] : token ? [{ type: 'inviteDetails', token }] : [];
    setNavigation({ tab: target, stacks: registration.length ? { [target]: registration } : {} });

    changed();

  }

  function finishAlerts(setup: Extract<Page, { type: 'alertSetup' }>, denied: boolean) {
    if (account) void AsyncStorage.removeItem(setupStorageKey(account.id)).catch(() => {});
    const token = setup.token ?? activeInviteToken.current;
    const next: Page = token ? { type: 'inviteDetails', token } :
      { type: 'profile', kind: setup.role === 'vendor' ? 'vendor' : 'market' };
    setStack(pages => pages.at(-1) === setup ? [...pages.slice(0, -1), next] : pages);
    if (denied) setNotice(t('Notificações desativadas neste aparelho. Você pode ativá-las na sua conta.'));
  }

  function clearInviteFlow() {
    activeInviteToken.current = undefined;
    void rememberInviteLink();
    if (account) void AsyncStorage.removeItem(invitedRegistrationKey(account.id)).catch(() => {});
  }

  function finishInviteRegistration(publication: ProfilePublicationPage) {
    const reference = publication.invite;
    if (!reference) { finishProfilePublication(publication); return; }
    void api.inviteRegistrationOutcome(publication.id).then(outcome => {
      if (outcome !== 'confirmed' && outcome !== 'applied') throw new Error(outcome ?? 'private_invite_unavailable');
      clearInviteFlow();
      changed();
      finishProfilePublication(publication);
      setNotice(t(outcome === 'applied' ? 'Negócio publicado. Solicitação enviada para aprovação.' : 'Negócio publicado e participação confirmada.'));
    }).catch(failure => {
      const retryable = typeof failure === 'object' && failure && 'message' in failure &&
        ['network_unavailable', 'service_unavailable'].includes(String(failure.message));
      if (!retryable) clearInviteFlow();
      if (!retryable) finishProfilePublication(publication);
      setNotice(t('Seu negócio foi publicado. Não foi possível confirmar a participação.') + ' ' + errorMessage(failure));
    });
  }

  function gated(title: string, text: string) {

    return <><Empty title={title} body={text} /><Button onPress={login}>{t('Entrar ou criar conta')}</Button></>;

  }

  function renderScreen(page?: Page) {
    const renderPage: RenderPage = (body, header) => <PageViewport compact={compact} showHeader={showHeader}
      title={header?.title ?? currentPageTitle(tab, page, role)} backAction={header?.back ?? (page && { onPress: () => {
        if (page.type === 'inviteDetails' && page.token) clearInviteFlow();
        if (page.type === 'alertSetup') { finishAlerts(page, false); return; }
        back();
      } })}
      notificationBell={notificationScope && page?.type !== 'notifications'
        ? { count: notifications.count, onPress: () => push({ type: 'notifications' }) } : undefined}
      headerProgress={headerProgress} profileDetail={page?.type === 'detail'} profileHero={header?.profileHero}
      summary={header?.summary} refreshControl={header?.refreshControl} floatingAction={header?.floatingAction} notice={notice} registerScrollReset={registerScrollReset}
      bottomClearance={showHeader && !isEditingPage(page) ? navHeight + navBottom + 16 : 0}>{body}</PageViewport>;

    function participations(marketId?: string, section?: 'openings' | 'entries', listingId?: string, listingDay?: string,
      decisionAlert?: ApplicationDecisionAlert, initialPending?: boolean) {
      return account ? <ParticipationHub key={(listingId ?? marketId ?? 'all') + '/' + (section ?? 'entries')}
        marketId={marketId} initialSection={section} vendorMode={role === 'vendor'}
        discoveryLocation={role === 'vendor' && !marketId && !listingId ? location : undefined} discoveryRadius={filters.radius}
        openMarket={id => open('market', id)} openVendor={id => open('vendor', id)} listingId={listingId} listingDay={listingDay}
        decisionAlert={decisionAlert} initialPending={initialPending}
        revision={revision} onChange={changed} renderPage={renderPage} addVendor={() => push({ type: 'profile', kind: 'vendor' })}
        applyOpening={opening => push({ type: 'listingApplication', opening })}
        editOpening={opening => push({ type: 'opening', date: { id: opening.occurrence_id, day: opening.day },
          marketId: opening.market_id, marketName: opening.market, opening })} /> :
        renderPage(gated(t('Participações'), t('Entre para gerenciar inscrições, vagas e convites.')));
    }

    if (hasLanguagePreference === undefined) return renderPage(<SplashScreen loadingPreference />);
    if (!hasLanguagePreference) return renderPage(<WelcomeLanguage saving={savingLanguage} choose={chooseLanguage} />);
    if (!configured) return renderPage(<Empty title={t('ComaBem ainda não está configurado')}
      body={t('Configure a conexão com o projeto Supabase do ComaBem para abrir a prévia.')} />);
    if (!ready) return renderPage(<SplashScreen />);
    if (needsRole) return renderPage(roleError ? <>
      <ErrorText>{roleError}</ErrorText>
      <Button variant="secondary" onPress={() => { setRoleError(''); setRoleAttempt(value => value + 1); }}>{t('Tentar novamente')}</Button>
      {account && <Button variant="danger" icon="delete-outline" onPress={() => setModal('delete')}>{t('Excluir minha conta')}</Button>}
    </> : role === null ? <RolePicker signupLanguage={language} savedLanguage={account?.language}
      scrollToTop={scrollToTop} selected={(value, city, vendorCity) => roleSelected(value, city, vendorCity, true)}
      prepareRole={async value => {
        if (!account) return;
        const key = setupStorageKey(account.id);
        await (value === 'consumer' ? AsyncStorage.removeItem(key) : AsyncStorage.setItem(key, value)).catch(() => {});
      }}
      preference={preferredLocation} rememberLocation={profileLocation.remember} /> : <ActivityIndicator color={color.green} />);

    if (page?.type === 'alertSetup' && account && role === page.role) return renderPage(
      <PushAlertSettings key={account.id + '/' + role} recipient={account.id} role={role} language={language}
        onContinue={denied => finishAlerts(page, denied)} />);
    if (page?.type === 'bulkOpenings' && role === 'admin') return (
      <BulkOpeningWizard market={page.market} date={page.date} dates={page.dates} scrollToTop={scrollToTop} renderPage={renderPage}
        initialCategory={page.initialCategory}
        cancel={back} done={() => saved(t('Anúncios publicados.'))} />);
    if (page?.type === 'createInvite' && role === 'admin') return renderPage(
      <PrivateInviteEditor market={page.market} date={page.date} dates={page.dates} scrollToTop={scrollToTop}
        cancel={back} done={() => saved(t('Convite criado.'))} />);
    if (page?.type === 'privateInvites' && role === (page.marketId ? 'admin' : 'vendor')) return renderPage(<>
      {!page.marketId && <Button icon="camera-plus-outline" onPress={() => push({ type: 'inviteScanner' })}>{t('Escanear convite')}</Button>}
      <PrivateInvites marketId={page.marketId} revision={revision} open={invite => push({ type: 'inviteDetails', invite })}
        manageRequests={() => push({ type: 'participations', marketId: page.marketId, section: 'entries', initialPending: true })} />
    </>);
    if (page?.type === 'inviteScanner' && role === 'vendor') return renderPage(
      <InviteScanner focused={page === stack.at(-1)} onOpen={openInviteLink} />);
    if (page?.type === 'inviteDetails') return renderPage(
      <InviteDetails token={page.token} invite={page.invite} signedIn={!!account} vendorRole={role === 'vendor'} login={login}
        selectRole={switchRole}
        register={reference => {
          if (!account) return;
          const registration = { ...reference, request: randomUUID() };
          void AsyncStorage.setItem(invitedRegistrationKey(account.id), JSON.stringify({ reference: registration })).catch(() => {});
          push({ type: 'profile', kind: 'vendor', invite: registration });
        }}
        done={(invite, accepted) => {
          clearInviteFlow();
          changed();
          if (accepted) setStack(pages => [...pages.slice(0, -1),
            { type: 'detail', kind: 'market', id: invite.market_id, dateId: invite.dates[0]?.id }]);
          else back();
          setNotice(t(accepted ? invite.link_type === 'general' && invite.request_status !== 'confirmed'
            ? 'Solicitação enviada. Aguarde a aprovação do organizador.' : 'Participação confirmada.' : 'Convite recusado.'));
        }}
        dismiss={() => { clearInviteFlow(); back(); }} />);

    if (page?.type === 'detail' || page?.type === 'roster') return <EntityDetail key={page.type + page.kind + page.id} renderPage={renderPage}
      kind={page.kind} id={page.id} signedIn={!!account} vendorMode={role === 'vendor'} adminMode={role === 'admin'}
      initialDateId={page.type === 'detail' ? page.dateId : undefined}
      initialTab={page.type === 'detail' ? page.initialTab : undefined}
      roster={page.type === 'roster' ? {
        section: page.section, dateId: marketDates[page.id]?.id, day: marketDates[page.id]?.day,
        chooseDate: dateId => setMarketDates(current => ({ ...current, [page.id]: { id: dateId } })),
        openSection: (section, pendingDay) => {
          if (pendingDay) setMarketDates(current => ({ ...current, [page.id]: { day: pendingDay } }));
          push({ ...page, section, filter: pendingDay ? { status: 'applied' } : undefined });
        },
        details: page.filter ? { filter: page.filter, changeFilter: updateRoster } : undefined,
      } : undefined}
      rosterTools={role === 'admin' ? (market, date, dates) => <Panel>
        {date && <>
          <Button icon="bullhorn-outline" disabled={date.canceled || date.ended}
            onPress={() => push({ type: 'bulkOpenings', market, date, dates })}>{t('Criar anúncios')}</Button>
          <Button variant="secondary" icon="account-check-outline" disabled={date.canceled || date.ended}
            onPress={() => push({ type: 'createInvite', market, date, dates })}>{t('Convidar expositor')}</Button>
        </>}
        <Button variant="secondary" icon="email-outline" onPress={() => push({ type: 'privateInvites', marketId: market.id })}>
          {t('Convites enviados')}
        </Button>
      </Panel> : undefined}
      createRosterOpening={(market, date, dates, initialCategory) => push({ type: 'bulkOpenings', market, date, dates, initialCategory })}
      revision={revision} login={guestPreview ? undefined : login} open={open}
      edit={profile => push(page.type === 'roster' || profile.photos_deferred ? { type: 'profile', kind: page.kind, profileId: profile.id } :
        { type: 'profile', kind: page.kind, profile })}
      showRoster={showRoster}
      marketDeleted={() => {
        changed();
        setNavigation({ tab: 'markets', stacks: {} });
        setNotice(t('Feira excluída.'));
      }}
      showListing={(marketId, listingId, listingDay) => push({ type: 'participations', marketId, section: 'openings', listingId, listingDay })}
      showParticipations={(marketId, section) => push({ type: 'participations', marketId, section })}
      manage={manageMarket} changed={changed} />;

    if (page?.type === 'profile') {
      if (!account) return renderPage(gated(t('Cadastro'), t('Entre para continuar o cadastro.')));
      if (role !== (page.kind === 'market' ? 'admin' : 'vendor')) return renderPage(<>
        <Empty title={t('Cadastro')} body={t('Troque para o perfil apropriado para continuar o cadastro.')} />
        <Button onPress={switchRole}>{t('Trocar de perfil')}</Button>
      </>);
      const editorProps = {
        cancel: () => { if (page.invite) clearInviteFlow(); back(); }, scrollToTop, renderPage,
        done: (id: string, city: City) => {
          changed();
          if (page.kind === 'vendor' && !defaultCity) setDefaultCity(city);
          if (page.profile || page.profileId) { back(); setNotice(t('Cadastro atualizado.')); }
          else {
            setNotice('');
            if (page.invite) void AsyncStorage.setItem(invitedRegistrationKey(account.id),
              JSON.stringify({ reference: page.invite, publication: { id, city } })).catch(() => {});
            setStack(values => values.at(-1) === page
              ? [...values.slice(0, -1), { type: 'profilePublication', kind: page.kind, id, city, invite: page.invite }]
              : values);
          }
        },
      };
      return page.profileId ? <ExistingProfileEditor {...editorProps} id={page.profileId} kind={page.kind} /> :
        <ProfileEditor {...editorProps} inviteRegistration={page.invite} initial={page.profile} kind={page.kind}
          draftKey={Platform.OS === 'web' && !page.profile ? account.id + '/' + page.kind : undefined} />;
    }

    if (page?.type === 'profilePublication') return <ProfilePublicationScreen publication={page}
      onComplete={page.invite ? finishInviteRegistration : finishProfilePublication} notice={page.invite ? notice : undefined} />;
    if (page?.type === 'vendorConfiguration' && role === 'vendor') return renderPage(
      <VendorConfiguration key={page.id} id={page.id} revision={revision}
        view={() => open('vendor', page.id)}
        deleted={() => saved(t('Expositor excluído.'))}
        edit={() => push({ type: 'profile', kind: 'vendor', profileId: page.id })} />);

    if (page?.type === 'schedule' || page?.type === 'date') return renderPage(
      <ScheduleEditor market={page.market} date={page.date} configureSchedule={page.type === 'schedule'}
        cancel={back} done={() => saved(t('Agenda salva.'))} />);
    if (page?.type === 'opening') return renderPage(<OpeningEditor date={page.date} marketId={page.marketId}
      marketName={page.marketName} marketCity={page.marketCity} existing={page.opening} specificDateOnly={page.specificDateOnly} initialCategory={page.initialCategory}
      cancel={back} done={() => saved(t('Vaga salva.'))} />);
    if (page?.type === 'notifications' && notificationScope) return <NotificationInbox key={notificationScope}
      onOpen={openInboxNotification} onClear={refreshNotifications} refreshRevision={notifications.refreshRevision}
      openInvites={role === 'vendor' ? () => push({ type: 'privateInvites' }) : undefined}
      renderPage={renderPage} scrollToTop={scrollToTop} />;
    if (page?.type === 'bookingRemoval' && account && role === 'vendor') return renderPage(
      <BookingRemovalDetails notice={page.notice} />);
    if (page?.type === 'pushAlerts' && pushAlertRecipient && pushAlertRole) return renderPage(
      <PushAlertSettings key={`${pushAlertRecipient}/${pushAlertRole}`} recipient={pushAlertRecipient} role={pushAlertRole} language={language} />);
    if (page?.type === 'participations') return participations(page.marketId, page.section, page.listingId, page.listingDay, page.decisionAlert, page.initialPending);
    if (page?.type === 'listingApplication') return <ListingApplicationForm opening={page.opening} renderPage={renderPage}
      cancel={back} done={receipt => {
        changed();
        setStack(pages => pages.at(-1) === page ? [...pages.slice(0, -1), { type: 'applicationReceipt', receipt }] : pages);
      }} />;
    if (page?.type === 'applicationReceipt') return renderPage(
      <ApplicationSent receipt={page.receipt} viewApplication={() => {
        const { marketId, listings } = page.receipt;
        const target: Page = listings.length === 1
          ? { type: 'participations', marketId, listingId: listings[0].id, section: 'entries', initialPending: true }
          : { type: 'participations', section: 'entries', initialPending: true };
        setStack(pages => pages.at(-1) === page ? [...pages.slice(0, -1), target] : pages);
      }} />);
    if (page?.type === 'businesses' && role === 'vendor') return renderPage(<MyBusinesses revision={revision} {...vendorCardActions} />);
    if (page?.type === 'language') return renderPage(
      <View accessibilityRole="radiogroup" accessibilityLabel={t('Idioma')} style={styles.languageOptions}>
        {languages.map(({ id, label }) => {
          const selected = language === id;
          const saving = savingLanguage === id;
          return <Pressable key={id} accessibilityRole="radio" accessibilityLabel={label} accessibilityLanguage={id}
            aria-checked={selected} accessibilityState={{ busy: saving, disabled: !!savingLanguage }} disabled={!!savingLanguage}
            onPress={() => void chooseLanguage(id)} style={({ pressed }) => [ui.inlineField, pressed && ui.pressed]}>
            <Text style={ui.pickerValue}>{label}</Text>
            {saving ? <ActivityIndicator color={color.green} size="small" /> :
              <Icon name={selected ? 'check-circle-outline' : 'checkbox-blank-circle-outline'} size={20}
                tint={selected ? color.green : color.muted} />}
          </Pressable>;
        })}
      </View>);

    if (tab === 'dashboard' && hasDashboard) {
      const vendor = role === 'vendor';
      return renderPage(<RoleDashboard vendor={vendor} section={dashboardSection} select={section => {
        if (section !== dashboardSection) scrollToTop();
        setDashboardSection(section);
      }}
        profiles={vendor ? <MyBusinesses revision={revision} {...vendorCardActions} /> :
          <MyMarkets revision={revision} {...marketCardActions} prominentManage />}
        events={vendor ? <VendorUpcoming revision={revision} open={openBooking} agenda={() => {
          setAgendaSelection({ status: 'roster' });
          changeTab('calendar');
        }} /> : <OrganizerUpcoming revision={revision} open={(id, dateId) => push({ type: 'detail', kind: 'market', id, dateId })} />} />);
    }

    if (tab === 'markets' && role === 'admin') return renderPage(<MyMarkets revision={revision} {...marketCardActions} />);
    if (tab === 'account') return renderPage(<>
      {account ? <Panel>
        <Text style={ui.body}>{account.email}</Text>
        <Button variant="secondary" icon="account-switch-outline" onPress={switchRole}>{t('Trocar de perfil')}</Button>
        {role === 'vendor' && <Button variant="secondary" icon="storefront-outline"
          onPress={() => push({ type: 'businesses' })}>{t('Meus negócios')}</Button>}
        {role === 'vendor' && <Button variant="secondary" icon="email-outline"
          onPress={() => push({ type: 'privateInvites' })}>{t('Convites de feiras')}</Button>}
        {pushAlertRecipient && <Button variant="secondary" icon="bell-outline"
          onPress={() => push({ type: 'pushAlerts' })}>{t('Ativar alertas')}</Button>}
        <AccountSafety key={account.id} changed={changed} />
        <Button variant="secondary" icon="logout" onPress={() => void disconnectPushAlerts(account.id).then(() => api.signOut())
          .then(() => setNotice(t('Você saiu da conta.'))).catch(failure => setNotice(errorMessage(failure)))}>{t('Sair da conta')}</Button>
        <Button variant="danger" icon="delete-outline" onPress={() => setModal('delete')}>{t('Excluir minha conta')}</Button>
      </Panel> : guestPreview ? <Text style={ui.body}>{t('Nesta prévia pública, você pode explorar feiras e expositores.')}</Text> :
        <Button onPress={login}>{t('Entrar ou criar conta')}</Button>}
      <Button variant="secondary" icon="translate" onPress={() => push({ type: 'language' })}>{t('Idioma')}</Button>
      <Button variant="secondary" icon="shield-outline"
        onPress={() => openUrl(process.env.EXPO_PUBLIC_CIRCUITO_PRIVACY_URL || 'https://comabem-suporte.pages.dev/privacidade')}>{t('Política de privacidade')}</Button>
      <AccountVersion />
    </>);
    if (tab === 'ads' && role === 'vendor') return participations(undefined, 'openings');
    if (tab === 'calendar' && role === 'vendor') return renderPage(<VendorAgenda revision={revision}
      selection={agendaSelection} select={setAgendaSelection}
      add={() => push({ type: 'profile', kind: 'vendor' })}
      listing={openBooking} />);

    return <Explore renderPage={renderPage} open={open} filters={marketFilters} location={location} change={setFilters} revision={revision} />;
  }

  return <DefaultCityContext.Provider value={defaultCity}><SafeAreaView style={styles.safe}>
    <View style={styles.flex}>

      <BlurTargetView ref={navBackdrop} style={styles.flex}>
        <Image source={require('./assets/comabem-background.png')} resizeMode="stretch" pointerEvents="none"
          accessible={false} style={[StyleSheet.absoluteFill, { width: '100%', height: '100%' }]} />

        <StatusBar style="dark" />

        {[undefined, ...stack].map((screen, depth) => <Activity key={tab + '/' + depth}
          mode={depth === stack.length ? 'visible' : 'hidden'}>{renderScreen(screen)}</Activity>)}
      </BlurTargetView>

      {showNavigation && !androidKeyboardVisible && <View pointerEvents="box-none" style={styles.navPosition}>
        <View accessibilityRole="tablist" accessibilityLabel={t('Menu principal')} style={[styles.nav, styles.glassShadow]}
          onLayout={event => setNavHeight(event.nativeEvent.layout.height)}>
          <NavigationGlass target={navBackdrop} radius={30} />
          {tabs.filter(item => item.id === 'dashboard' ? hasDashboard : !item.role || item.role === role).map(item => {
            const selected = !page && tab === item.id;
            return <Pressable key={item.id} accessibilityRole="tab" accessibilityLabel={t(item.label)}
              aria-selected={selected} onPress={() => changeTab(item.id)}
              style={({ pressed }) => [styles.navItem, selected && styles.navItemActive, pressed && ui.pressed]}>
              <Icon name={item.icon} size={23} tint={selected ? color.green : color.ink} />
              <Text style={[styles.navLabel, selected && styles.navLabelActive]}>{t(item.label)}</Text>
            </Pressable>;
          })}
        </View>
      </View>}
    </View>

    {modal === 'login' && <Login callbackError={loginError} close={() => setModal(undefined)} />}

    {modal === 'role' && <Sheet title={t('Trocar de perfil')} onClose={() => setModal(undefined)}>

      <RolePicker current={role ?? undefined} selected={roleSelected} cityChanged={setDefaultCity}
        preference={preferredLocation} rememberLocation={profileLocation.remember} />

    </Sheet>}

    {modal === 'delete' && <DeleteAccount close={() => setModal(undefined)} deleted={() => {
      if (Platform.OS === 'web' && account) {
        clearRegistrationDraft(account.id + '/market');
        clearRegistrationDraft(account.id + '/vendor');
      }
      setModal(undefined); setNavigation({ tab: 'explore', stacks: {} }); setNotice(t('Conta excluída.'));

    }} />}

  </SafeAreaView></DefaultCityContext.Provider>;

}

function NavigationGlass({ target, radius }: { target: BlurViewProps['blurTarget']; radius: number }) {
  return <View pointerEvents="none" style={[styles.glassSurface, { borderRadius: radius }]}>
    <BlurView blurTarget={target} blurMethod="dimezisBlurViewSdk31Plus" intensity={26} style={StyleSheet.absoluteFill} />
    <View style={styles.glassTint} />
  </View>;
}

function PageViewport({ children, compact, showHeader, title, backAction, notificationBell, headerProgress, profileDetail, profileHero,
  summary, refreshControl, floatingAction, notice, bottomClearance, registerScrollReset }: {
  children: ReactNode; compact: boolean; showHeader: boolean; title: string;
  backAction?: { onPress: () => void; disabled?: boolean }; headerProgress: SharedValue<number>;
  notificationBell?: { count: number; onPress: () => void };
  profileDetail: boolean; profileHero?: ReactNode; summary?: ReactNode; refreshControl?: ReactElement; floatingAction?: ReactNode; notice: string; bottomClearance: number;
  registerScrollReset: (reset: () => void) => () => void;
}) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const backdrop = useRef<ComponentRef<typeof View>>(null);
  const [headerHeight, setHeaderHeight] = useState(headerMinHeight);
  const [floatingHeight, setFloatingHeight] = useState(0);
  const scrollOffset = useSharedValue(0);
  const viewportHeight = useSharedValue(0);
  const pageScroll = useMemo(() => ({ offset: scrollOffset, height: viewportHeight }), [scrollOffset, viewportHeight]);
  const headerScrolledAway = useSharedValue(false);
  const headerScrollAnchor = useSharedValue(0);
  const savedScroll = useRef({ offset: 0, headerHidden: false });
  const pendingRestore = useRef<typeof savedScroll.current | null>(null);
  const size = useRef({ viewport: 0, content: 0 });

  const onPageScroll = useAnimatedScrollHandler(event => {
    const maxOffset = Math.max(0, event.contentSize.height - event.layoutMeasurement.height);
    const offset = Math.max(0, Math.min(event.contentOffset.y, maxOffset));
    scrollOffset.set(offset);

    if (offset <= headerScrollThreshold) {
      headerScrollAnchor.set(0);
      headerScrolledAway.set(false);
      return;
    }

    // Track the lowest offset while visible and the highest offset while hidden.
    const hidden = headerScrolledAway.get();
    const anchor = headerScrollAnchor.get();
    const distance = hidden ? anchor - offset : offset - anchor;
    if (distance <= 0 || distance >= headerScrollThreshold) headerScrollAnchor.set(offset);
    if (distance >= headerScrollThreshold) headerScrolledAway.set(!hidden);
  });

  const restoreScroll = useCallback(() => {
    const target = pendingRestore.current;
    if (!target || !scroll.current || size.current.viewport === 0) return;

    const maxOffset = Math.max(0, size.current.content - size.current.viewport);
    const offset = Math.min(target.offset, maxOffset);
    if (target.offset <= maxOffset + 1) pendingRestore.current = null;
    scrollOffset.set(offset);
    headerScrollAnchor.set(offset);
    headerScrolledAway.set(target.headerHidden && offset > headerScrollThreshold);
    scroll.current.scrollTo({ y: offset, animated: false });
  }, [scrollOffset, headerScrollAnchor, headerScrolledAway]);

  const scrollToTop = useCallback(() => {
    pendingRestore.current = null;
    savedScroll.current = { offset: 0, headerHidden: false };
    scrollOffset.set(0);
    headerScrollAnchor.set(0);
    headerScrolledAway.set(false);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [scrollOffset, headerScrollAnchor, headerScrolledAway]);

  useLayoutEffect(() => {
    const unregister = registerScrollReset(scrollToTop);
    pendingRestore.current = savedScroll.current.offset > 0 ? savedScroll.current : null;
    const frame = requestAnimationFrame(restoreScroll);
    return () => {
      cancelAnimationFrame(frame);
      savedScroll.current = pendingRestore.current ?? { offset: scrollOffset.get(), headerHidden: headerScrolledAway.get() };
      pendingRestore.current = null;
      unregister();
    };
  }, [registerScrollReset, scrollToTop, restoreScroll, scrollOffset, headerScrolledAway]);

  const headerOffset = showHeader ? headerHeight : 0;
  const pagePadding = compact ? layout.compactPagePadding : layout.pagePadding;
  const noticeText = !!notice && <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text>;

  return <View style={styles.flex}>
    {showHeader && <PageHeader title={title} compact={compact} backdrop={backdrop} height={headerHeight}
      onHeightChange={setHeaderHeight} backAction={backAction} notificationBell={notificationBell}
      progress={headerProgress} scrolledAway={headerScrolledAway} />}
    <BlurTargetView ref={backdrop} style={styles.flex}>
      <PageScrollContext.Provider value={pageScroll}>
        <MapScrollView ref={scroll} animated refreshControl={refreshControl} testID="page-scroll" style={styles.flex}
          onScroll={showHeader ? onPageScroll : undefined} scrollEventThrottle={16}
          onLayout={event => {
            const height = event.nativeEvent.layout.height;
            size.current.viewport = height;
            viewportHeight.set(height);
            restoreScroll();
          }}
          onContentSizeChange={(_width, height) => { size.current.content = height; restoreScroll(); }}
          onScrollBeginDrag={() => { pendingRestore.current = null; }}
          stickyHeaderIndices={profileHero ? [0] : undefined}
          contentContainerStyle={[styles.content, {
            paddingTop: profileHero ? 0 : headerOffset + (profileDetail ? 0 : 10),
            paddingHorizontal: profileDetail ? 0 : pagePadding,
          }, !!profileHero && styles.profileContent, bottomClearance > 0 && { paddingBottom: bottomClearance + (floatingAction ? Math.max(56, floatingHeight + 8) : 0) }]}>
          {profileHero ? <View style={{ paddingTop: headerOffset }} testID="profile-hero">{profileHero}</View> : null}
          {profileHero ? <View style={styles.profileForeground} testID="profile-details">{noticeText}{children}</View> :
            <>{summary}{noticeText}{children}</>}
        </MapScrollView>
      </PageScrollContext.Provider>
    </BlurTargetView>
    {floatingAction && <View pointerEvents="box-none" onLayout={event => setFloatingHeight(event.nativeEvent.layout.height)} style={{
      position: 'absolute', bottom: bottomClearance, alignSelf: 'center', zIndex: 2,
    }}>{floatingAction}</View>}
  </View>;
}

function PageHeader({ title, compact, backdrop, height, onHeightChange, backAction, notificationBell, progress, scrolledAway }: {
  title: string; compact: boolean;
  backdrop: BlurViewProps['blurTarget']; height: number; onHeightChange: (height: number) => void;
  backAction?: { onPress: () => void; disabled?: boolean }; progress: SharedValue<number>;
  notificationBell?: { count: number; onPress: () => void };
  scrolledAway: SharedValue<boolean>;
}) {
  const hasBack = !!backAction;
  const reducedMotion = useReducedMotion();
  const sideStyle = [styles.pageHeaderSide, compact && styles.compactPageHeaderSide];
  const [titleHidden, setTitleHidden] = useState(false);
  const headerTravel = height + headerFadeHeight;

  useAnimatedReaction(() => scrolledAway.get(), (hidden, previous) => {
    if (hidden !== previous) scheduleOnRN(setTitleHidden, hidden);
  });
  const scrollProgress = useDerivedValue(() => withTiming(scrolledAway.get() ? 1 : 0, {
    duration: reducedMotion ? 95 : 140,
    easing: headerEasing,
    reduceMotion: ReduceMotion.Never,
  }));
  const scrollMotion = useAnimatedStyle(() => {
    const position = scrollProgress.get();
    return {
      opacity: 1 - position,
      transform: [{ translateY: reducedMotion ? 0 : -headerTravel * position }],
    };
  });

  useEffect(() => {
    progress.set(withTiming(hasBack ? 1 : 0, {
      duration: reducedMotion ? 95 : 140,
      easing: headerEasing,
      reduceMotion: ReduceMotion.Never,
    }));
  }, [hasBack, progress, reducedMotion]);

  const brandMotion = useAnimatedStyle(() => {
    const position = progress.get();
    return {
      opacity: reducedMotion ? 1 - position : interpolate(position, [0, 0.65], [1, 0], Extrapolation.CLAMP),
      transform: [{ translateX: reducedMotion ? 0 : -22 * position }, { scale: reducedMotion ? 1 : 1 - 0.06 * position }],
    };
  });
  const backMotion = useAnimatedStyle(() => {
    const position = progress.get();
    return {
      opacity: reducedMotion ? position : interpolate(position, [0.28, 1], [0, 1], Extrapolation.CLAMP),
      transform: [{ translateX: reducedMotion ? 0 : 12 * (1 - position) }, { scale: reducedMotion ? 1 : 0.94 + 0.06 * position }],
    };
  });

  return <View pointerEvents="box-none" style={[styles.headerOverlay, { height: headerTravel }]}>
    <View testID="page-header" pointerEvents="box-none" style={styles.pageHeader}
      onLayout={event => onHeightChange(event.nativeEvent.layout.height)}>
      <Animated.View testID="page-header-content" pointerEvents="none" aria-hidden={titleHidden}
        accessibilityElementsHidden={titleHidden} importantForAccessibility={titleHidden ? 'no-hide-descendants' : 'auto'}
        style={[styles.pageHeaderContent, compact && styles.compactPageHeaderContent, scrollMotion]}>
        <HeaderBackdrop target={backdrop} style={styles.headerBackdrop} />
        <View style={sideStyle}>
          <Animated.View testID="page-header-brand" aria-hidden={hasBack}
            accessibilityElementsHidden={hasBack} importantForAccessibility={hasBack ? 'no-hide-descendants' : 'auto'}
            style={[styles.pageHeaderLeading, brandMotion]}>
            <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}
              style={[styles.brand, styles.headerText, compact && styles.compactBrand]}>
              Coma<Text style={styles.brandAccent}>Bem</Text>
            </Text>
          </Animated.View>
        </View>
        <Text accessibilityRole="header" accessibilityLabel={title} numberOfLines={2}
          style={[styles.pageTitle, styles.headerText, compact && styles.compactPageTitle]}>
          {title}
        </Text>
        <View style={sideStyle} />
      </Animated.View>
      {notificationBell && <Animated.View pointerEvents={titleHidden ? 'none' : 'box-none'} aria-hidden={titleHidden}
        accessibilityElementsHidden={titleHidden} importantForAccessibility={titleHidden ? 'no-hide-descendants' : 'auto'}
        style={[styles.pageHeaderBellSlot, compact && styles.compactPageHeaderBellSlot, scrollMotion]}>
        <NotificationBell {...notificationBell} />
      </Animated.View>}
      <Animated.View pointerEvents={hasBack ? 'box-none' : 'none'} aria-hidden={!hasBack}
        accessibilityElementsHidden={!hasBack} importantForAccessibility={hasBack ? 'auto' : 'no-hide-descendants'}
        style={[sideStyle, styles.pageHeaderBackSlot, compact && styles.compactPageHeaderBackSlot, backMotion]}>
        <Pressable testID="page-header-back" accessibilityRole="button" accessibilityLabel={t('Voltar')}
          accessibilityState={{ disabled: !backAction || backAction.disabled }} disabled={!backAction || backAction.disabled}
          onPress={backAction?.onPress}
          style={({ pressed }) => [styles.headerBackButton, (pressed || backAction?.disabled) && ui.pressed]}>
          <Icon name="arrow-left" size={24} />
        </Pressable>
      </Animated.View>
    </View>
  </View>;
}

function WelcomeLanguage({ saving, choose }: { saving?: Language; choose: (language: Language) => Promise<void> }) {
  return <View style={styles.welcome}>
    <Image source={require('./assets/comabem-artwork.png')} resizeMode="contain" accessibilityLabel="ComaBem" style={styles.splashLogo} />
    <View style={styles.welcomeCopy}>
      <Text accessibilityRole="header" accessibilityLanguage="pt-BR" style={[ui.heading, styles.welcomeText]}>Escolha seu idioma</Text>
      <Text accessibilityLanguage="en" style={[ui.body, styles.welcomeText]}>Choose your language</Text>
    </View>
    <View style={styles.languageOptions}>
      {languages.map(option => <Button key={option.id} variant={option.id === 'pt-BR' ? 'primary' : 'secondary'}
        busy={saving === option.id} disabled={!!saving} onPress={() => void choose(option.id)}>{option.label}</Button>)}
    </View>
  </View>;
}

const publicationCelebrationDuration = 5000;
const popperBurst = {
  from: { transform: [{ translateY: 0 }, { scale: 1 }], opacity: 0.8 },
  '24%': { transform: [{ translateY: -10 }, { scale: 1.18 }], opacity: 1 },
  '55%': { transform: [{ translateY: 0 }, { scale: 1 }], opacity: 1 },
  to: { transform: [{ translateY: 0 }, { scale: 1 }], opacity: 0.8 },
};
const popperEasing = cubicBezier(0.23, 1, 0.32, 1);

function ProfilePublicationScreen({ publication, onComplete, notice }: {
  publication: ProfilePublicationPage; notice?: string; onComplete: (publication: ProfilePublicationPage) => void;
}) {
  const { kind, id, city } = publication;
  const market = kind === 'market';
  const reducedMotion = useReducedMotion();
  const loadProfile = useCallback((signal: AbortSignal) =>
    market ? api.marketPage(id, signal, true) : api.vendorPage(id, signal), [id, market]);
  const { value: profile, loading, reload } = useResource<Profile | null>(loadProfile);
  const published = profile?.published === true;

  const completed = useRef(false);
  useEffect(() => {
    if (!published || completed.current) return;
    const timeout = setTimeout(() => {
      completed.current = true;
      onComplete(publication);
    }, publicationCelebrationDuration);
    return () => clearTimeout(timeout);
  }, [published, publication, onComplete]);

  let title: string;
  let status: string | undefined;
  if (loading) {
    title = t(market ? 'Publicando sua feira…' : 'Publicando seu perfil de expositor…');
  } else if (published) {
    title = t(market ? 'Parabéns! Sua feira foi publicada.' : 'Parabéns! Seu perfil de expositor foi publicado.');
    status = t(market ? 'Abrindo Gerenciar feira…' : 'Abrindo seu perfil de expositor…');
  } else if (!profile) {
    title = t('Cadastro salvo.');
    status = t('Não foi possível confirmar o status da publicação.');
  } else if (profile.review_ticket) {
    title = t('Em análise');
    status = t(publication.invite
      ? 'Seu negócio foi salvo. A vaga será confirmada quando o perfil for publicado e o convite continuar disponível.'
      : 'A moderação analisa o conteúdo e as fotos antes de publicar.');
  } else if (profile.review_rejected) {
    title = t('Ajustes necessários');
    status = t('Edite o cadastro para enviar o conteúdo para uma nova análise.');
  } else {
    title = t('Rascunho salvo.');
  }

  return <ScrollView style={styles.flex} contentContainerStyle={styles.celebration}>
    {published && <View aria-hidden style={styles.celebrationArt}>
      {[false, true].map(mirrored => <View key={String(mirrored)} style={mirrored && styles.mirroredPopper}>
        <Animated.View style={!reducedMotion ? {
          animationName: popperBurst, animationDuration: 1500, animationDelay: mirrored ? 180 : 0,
          animationIterationCount: 3, animationTimingFunction: popperEasing,
        } : undefined}>
          <Icon name="party-popper" size={48} tint={mirrored ? color.green : color.orange} />
        </Animated.View>
      </View>)}
    </View>}
    <Text accessibilityRole="header" accessibilityLiveRegion="polite" aria-live="polite" style={styles.celebrationTitle}>
      {title}
    </Text>
    <Text style={styles.celebrationStatus}>{cityLabel(city)}</Text>
    {status && <Text style={styles.celebrationStatus}>{status}</Text>}
    {(loading || (published && !reducedMotion)) && <ActivityIndicator aria-hidden color={color.green} />}
    {!loading && !profile && <Button variant="secondary" onPress={reload}>{t('Tentar novamente')}</Button>}
    {!!notice && <ErrorText>{notice}</ErrorText>}
    {!!notice && published && publication.invite && <Button onPress={() => onComplete(publication)}>{t('Tentar novamente')}</Button>}
    {!published && publication.invite && <Button variant="secondary" onPress={reload}>{t('Verificar publicação')}</Button>}
    {!published && !publication.invite && <Button onPress={() => onComplete(publication)}>
      {t(market ? 'Gerenciar feira' : 'Ver perfil do expositor')}
    </Button>}
  </ScrollView>;
}

function SplashScreen({ loadingPreference = false }: { loadingPreference?: boolean }) {
  return <View style={styles.splash}>
    <View style={styles.splashBlue} />
    <View style={styles.splashOrange} />
    <Image source={require('./assets/comabem-artwork.png')} resizeMode="contain" accessibilityLabel="ComaBem" style={styles.splashLogo} />
    {!loadingPreference && <Text style={styles.splashTitle}>{t('Descubra o melhor das feiras perto de você')}</Text>}
    <ActivityIndicator color={color.green} size="large" />
  </View>;
}

function RolePicker({ current, signupLanguage, savedLanguage, selected, prepareRole, cityChanged, preference, rememberLocation, scrollToTop }: {
  current?: AccountRole; signupLanguage?: Language; savedLanguage?: Language;
  prepareRole?: (role: AccountRole) => Promise<void>;
  selected: (role: AccountRole, city?: City, vendorCity?: City) => void; cityChanged?: (city?: City) => void;
  preference?: LocationPreference; rememberLocation: (value: LocationPreference) => void; scrollToTop?: () => void;
}) {

  const [accountCity, setAccountCity] = useState<City>();
  const [step, setStep] = useState<'details' | 'role'>('details');
  // The profile picker requests GPS only from its location button.
  const location = useDiscoveryLocation(false, accountCity, { preference });
  const { point, localityName, locationUpdated } = location;
  // The account city remains available when a device location is unavailable.
  const loadGpsCity = useCallback(async () => {
    if (!point || !localityName) return;
    await loadCityCatalog(validPoint(point, 'BR') ? 'BR' : 'US');
    return cityForLocality(localityName, point);
  }, [localityName, point]);
  const gpsCity = useResource(loadGpsCity, 0, !current && !!point && !location.city && !!localityName);
  const city = current && point ? accountCity : location.city ?? gpsCity.value;
  useEffect(() => {
    if (locationUpdated && point) rememberLocation({ mode: 'gps', point, localityName });
  }, [point, localityName, locationUpdated, rememberLocation]);
  const language = useLanguage();
  const phoneCity = city ?? location.city;
  const phoneCountry = phoneCity ? cityCountry(phoneCity) : language === 'en' ? 'US' : 'BR';
  const [name, setName] = useState('');

  const [phone, setPhone] = useState('');

  useEffect(() => {

    const controller = new AbortController();

    api.accountProfile(controller.signal).then(profile => {

      if (!controller.signal.aborted) { setName(value => value || profile.name || ''); setPhone(value => value || profile.phone || ''); setAccountCity(profile.city ?? undefined); }

    }).catch(() => {});

    return () => controller.abort();

  }, []);

  const [pending, setPending] = useState<AccountRole>();

  const [error, setError] = useState('');
  const [savingCity, setSavingCity] = useState(false);
  const [citySaved, setCitySaved] = useState(false);

  async function changeDefaultCity(next?: City) {
    if (savingCity || pending) return;
    location.chooseCity(next);
    setCitySaved(false);
    if (!current) return;
    setSavingCity(true);
    setError('');
    try {
      await api.saveDefaultCity(next);
      rememberLocation({ mode: 'manual' });
      setAccountCity(next);
      cityChanged?.(next);
      setCitySaved(true);
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setSavingCity(false); }
  }

  function detailsError() {
    if (name.trim().length < 2 || !normalizeCircuitoPhone(phone, phoneCountry)) {
      return t('Informe seu nome e um telefone válido com código de área.');
    }
    return !current && !city ? t('Escolha sua cidade para continuar.') : '';
  }

  function changeStep(next: 'details' | 'role') {
    if (pending) return;
    const issue = next === 'role' ? detailsError() : '';
    setError(issue);
    if (issue) return;
    Keyboard.dismiss();
    setStep(next);
    scrollToTop?.();
  }

  async function choose(role: AccountRole) {

    if (pending || savingCity) return;

    const normalized = normalizeCircuitoPhone(phone, phoneCountry);

    const issue = detailsError();
    if (issue || !normalized) return setError(issue);

    setPending(role);

    setError('');

    try {
      if (signupLanguage && signupLanguage !== savedLanguage) await api.saveAccountLanguage(signupLanguage);
      await prepareRole?.(role);
      const profile = await api.saveAccountProfile(role, name.trim(), normalized, city);
      if (!current && !point) rememberLocation({ mode: 'manual' });
      selected(role, city, profile.vendor_city ?? undefined);
    }

    catch (failure) { setError(errorMessage(failure)); }

    finally { setPending(undefined); }

  }

  return <>

    {!current && <View style={styles.authHero}>
      <View style={styles.authLogoWrap}><Image source={require('./assets/comabem-artwork.png')} resizeMode="contain" accessibilityLabel="ComaBem" style={styles.authLogo} /></View>
      <Text style={ui.small}>{t('Etapa {0} de {1}', step === 'details' ? 1 : 2, 2)}</Text>
      <Text accessibilityRole="header" style={[ui.heading, { textAlign: 'center' }]}>
        {t(step === 'details' ? 'Seus dados' : 'Como você quer usar o ComaBem?')}
      </Text>
    </View>}

    {(current || step === 'details') && <>
      <Field label={t('Seu nome')} icon="account-outline" value={name} onChangeText={setName} />

      <PhoneField value={phone} country={phoneCountry} onChange={setPhone} />
      <DiscoveryLocationField location={location} optional={!!current} disabled={!!pending || savingCity}
        onChoose={next => void changeDefaultCity(next)} onLocate={() => {
          setCitySaved(false);
          setError('');
          return location.locate();
        }} />
      {savingCity && <Text accessibilityLiveRegion="polite" style={ui.small}>{t('Salvando cidade...')}</Text>}
      {citySaved && <Text accessibilityLiveRegion="polite" style={ui.small}>{t('Cidade padrão salva.')}</Text>}

      {gpsCity.error && <NetworkState {...gpsCity} retry={gpsCity.reload} />}
      {!current && <Button disabled={location.locating || gpsCity.loading} onPress={() => changeStep('role')}>{t('Continuar')}</Button>}
    </>}

    {(current || step === 'role') && <>
      {current ? <SectionHeading>{t('Perfil de acesso')}</SectionHeading> : <>
        <Button variant="secondary" icon="arrow-left" disabled={!!pending} onPress={() => changeStep('details')}>{t('Voltar')}</Button>
        <Text style={ui.body}>{t('Você pode trocar de perfil em Minha conta.')}</Text>
    </>}
    {roles.map(item => <Panel key={item.id}>

      <Button icon={item.icon} variant={item.id === current ? 'primary' : 'secondary'} busy={pending === item.id}

        disabled={!!pending || savingCity} onPress={() => void choose(item.id)}>{t(item.label)}</Button>

      <Text style={ui.body}>{t(item.description)}</Text>

    </Panel>)}
    </>}

    <ErrorText>{error}</ErrorText>

  </>;

}

function Login({ close, callbackError }: { close: () => void; callbackError: string }) {
  type Method = 'apple' | 'google' | 'email' | BostonQaRole;
  const signInMethods = useResource(api.signInMethods);
  const [pending, setPending] = useState<Method>();
  const [showEmail, setShowEmail] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const passwordInput = useRef<ComponentRef<typeof TextInput>>(null);
  const [error, setError] = useState<string>();
  const busy = !!pending;
  const emailEnabled = signInMethods.value?.email ?? true;
  const googleEnabled = signInMethods.value?.google === true;
  const appleEnabled = Platform.OS === 'ios' && signInMethods.value?.apple === true;
  const bostonQaOptions = bostonQaEnabled && emailEnabled ? bostonQaCredentials : undefined;
  const hasAlternative = googleEnabled || appleEnabled || !!bostonQaOptions;
  const emailForm = emailEnabled && (showEmail || (!!signInMethods.value && !hasAlternative));
  const canSignInWithEmail = emailEnabled && !!email.trim() && !!password;

  async function signIn(method: Method) {
    if (busy || (method === 'email' && !canSignInWithEmail)) return;
    setPending(method); setError('');
    try {
      if (method === 'google') await api.signInWithGoogle();
      else if (method === 'apple') await api.signInWithApple();
      else if (method === 'email') await api.signInWithEmail(email, password);
      else await api.signInToBostonQa(method);
      if (method !== 'google' || Platform.OS !== 'web') close();
    }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setPending(undefined); }
  }

  return <Sheet title={t('Entrar no ComaBem')} onClose={() => { if (!busy) close(); }}
    contentKey={emailForm ? 'email' : 'options'}>
    {emailForm ? <>
      <Field label={t('E-mail')} icon="email-outline" keyboardType="email-address" autoComplete="username"
        autoCapitalize="none" autoCorrect={false} editable={!busy} value={email} onChangeText={setEmail}
        returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => passwordInput.current?.focus()} />
      <Field label={t('Senha')} icon="lock-outline" secureTextEntry autoComplete="current-password"
        inputRef={passwordInput} autoCapitalize="none" autoCorrect={false} editable={!busy} value={password} onChangeText={setPassword}
        returnKeyType="go" onSubmitEditing={() => void signIn('email')} />
      <Button busy={pending === 'email'} disabled={busy || !canSignInWithEmail}
        onPress={() => void signIn('email')}>{t('Entrar com e-mail')}</Button>
      {(hasAlternative || !signInMethods.value) && <Button variant="secondary" disabled={busy}
        onPress={() => { setError(''); setShowEmail(false); }}>{t('Outras opções de login')}</Button>}
    </> : <>
      <View style={styles.loginBrand}>
        <Image source={require('./assets/comabem-artwork.png')} resizeMode="contain" accessibilityLabel="ComaBem" style={styles.loginLogo} />
        <Text style={ui.body}>{t('Descubra o que está acontecendo nas feiras perto de você.')}</Text>
      </View>
      <NetworkState {...signInMethods} retry={signInMethods.reload} />
      {hasAlternative && <Text style={ui.body}>{t('Escolha como entrar ou criar sua conta.')}</Text>}
      {appleEnabled && <AppleSignInButton disabled={busy} onPress={() => void signIn('apple')} />}
      {googleEnabled && <Button variant="secondary" icon="google" busy={pending === 'google'} disabled={busy}
        onPress={() => void signIn('google')}>{t('Continuar com Google')}</Button>}
      {emailEnabled && <Button variant="secondary" icon="email-outline" disabled={busy}
        onPress={() => { setError(''); setShowEmail(true); }}>{t('Usar e-mail e senha')}</Button>}
      {signInMethods.value && !emailEnabled && !hasAlternative &&
        <ErrorText>{t('O login está indisponível neste momento.')}</ErrorText>}
      {bostonQaOptions && <>
        <SectionHeading>{t('Testes de Boston')}</SectionHeading>
        <Text style={ui.body}>{t('Para entrar com e-mail, use uma das contas abaixo e a senha {0}.', bostonQaOptions.password)}</Text>
        {([
          ['organizer', 'Organizador de teste'],
          ['vendor', 'Expositor de teste'],
          ['visitor-0', 'Consumidor de teste'],
        ] as const).map(([role, label]) => <Button key={role} variant="secondary" disabled={busy}
          onPress={() => void signIn(role)}>{t(label)}{'\n'}{bostonQaOptions.emails[role]}</Button>)}
      </>}
    </>}
    <ErrorText>{error ?? callbackError}</ErrorText>
  </Sheet>;
}

function DeleteAccount({ close, deleted }: { close: () => void; deleted: () => void }) {

  const [busy, setBusy] = useState(false);

  const [error, setError] = useState('');

  async function remove() {

    setBusy(true); setError('');

    try { await api.deleteAccount(); deleted(); }

    catch (failure) { setError(errorMessage(failure)); }

    finally { setBusy(false); }

  }

  return <Sheet title={t('Excluir sua conta?')} onClose={() => { if (!busy) close(); }}>

    <Text style={ui.body}>{t('Sua conta, feiras, cadastros e participações serão excluídos permanentemente.')}</Text>

    <ErrorText>{error}</ErrorText>

    <Button variant="danger" busy={busy} onPress={() => void remove()}>{t('Confirmar exclusão')}</Button>

    <Button variant="secondary" disabled={busy} onPress={close}>{t('Cancelar')}</Button>

  </Sheet>;

}

const styles = StyleSheet.create({

  safe: { flex: 1, backgroundColor: color.white },

  flex: { flex: 1 },


  headerOverlay: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 2, overflow: 'hidden' },
  headerBackdrop: { ...StyleSheet.absoluteFill, bottom: -headerFadeHeight },
  pageHeader: { width: '100%', maxWidth: 760, alignSelf: 'center' },
  pageHeaderContent: { flexDirection: 'row', alignItems: 'center',
    gap: 12, paddingHorizontal: layout.pagePadding, paddingVertical: 6, minHeight: headerMinHeight },
  headerText: { textShadowColor: 'rgba(255, 250, 247, 0.9)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 5 },
  compactPageHeaderContent: { gap: 7, paddingHorizontal: layout.compactPagePadding },
  pageHeaderSide: { width: 104, minHeight: headerBackSize },
  compactPageHeaderSide: { width: 98 },
  pageHeaderLeading: { ...StyleSheet.absoluteFill, alignItems: 'flex-start', justifyContent: 'center' },
  pageHeaderBackSlot: { position: 'absolute', top: 0, bottom: 0, left: layout.pagePadding, alignItems: 'flex-start', justifyContent: 'center' },
  compactPageHeaderBackSlot: { left: layout.compactPagePadding },
  pageHeaderBellSlot: { position: 'absolute', top: 0, bottom: 0, right: layout.pagePadding, justifyContent: 'center' },
  compactPageHeaderBellSlot: { right: layout.compactPagePadding },
  headerBackButton: { width: headerBackSize, height: headerBackSize, borderRadius: headerBackSize / 2,
    alignItems: 'center', justifyContent: 'center', backgroundColor: color.light },
  brand: { fontSize: 21, fontWeight: '900', color: color.ink, letterSpacing: -0.8, flexShrink: 0 },
  compactBrand: { fontSize: 18 },
  brandAccent: { color: color.green },
  pageTitle: { flex: 1, minWidth: 0, fontSize: 21, lineHeight: 25, fontWeight: '800', color: color.ink, textAlign: 'center' },
  compactPageTitle: { fontSize: 17, lineHeight: 21 },

  content: { width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: 30, gap: 14 },
  profileContent: { gap: 0 },
  // React Native and React Native Web render the sticky header at z-index 10.
  profileForeground: { marginTop: -30, zIndex: 11 },

  navPosition: { position: 'absolute', left: layout.compactPagePadding, right: layout.compactPagePadding, bottom: navBottom, alignItems: 'center' },
  nav: { width: '100%', maxWidth: 460, flexDirection: 'row', gap: 3, padding: 4, borderRadius: 30 },
  glassShadow: { boxShadow: '0 4px 16px rgba(23, 23, 23, 0.11)' },
  glassSurface: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  glassTint: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(255, 250, 247, 0.15)' },
  navItem: { flex: 1, minWidth: 0, minHeight: 54, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 3, paddingVertical: 4, gap: 3, borderRadius: 26 },
  navItemActive: { backgroundColor: 'rgba(255, 199, 165, 0.28)' },
  navLabel: { color: color.ink, textAlign: 'center', fontSize: 12, lineHeight: 15, fontWeight: '600' },
  navLabelActive: { color: color.green, fontWeight: '800' },

  notice: { backgroundColor: color.light, color: color.green, padding: 14, borderRadius: 16, fontWeight: '700', borderWidth: 1, borderColor: '#D6E8DC' },
  celebration: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 14, backgroundColor: color.paper },
  celebrationArt: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: color.light, borderRadius: 60, paddingHorizontal: 22, paddingVertical: 24, marginBottom: 8,
  },
  mirroredPopper: { transform: [{ scaleX: -1 }] },
  celebrationTitle: { color: color.ink, fontWeight: '900', fontSize: 30, textAlign: 'center' },
  celebrationStatus: { color: color.muted, fontSize: 16, textAlign: 'center' },
  splash: { minHeight: 560, alignItems: 'center', justifyContent: 'center', gap: 18, overflow: 'hidden', position: 'relative' },
  splashLogo: { width: 210, height: 180 },
  splashTitle: { color: color.ink, fontSize: 18, lineHeight: 25, fontWeight: '700', textAlign: 'center', maxWidth: 280 },
  splashBlue: { position: 'absolute', width: 240, height: 240, borderRadius: 120, backgroundColor: color.green, top: -135, left: -100 },
  splashOrange: { position: 'absolute', width: 210, height: 210, borderRadius: 105, backgroundColor: color.orange, bottom: -120, right: -80 },
  authHero: { alignItems: 'center', gap: 8, paddingVertical: 12 },
  welcome: { width: '100%', maxWidth: 360, alignSelf: 'center', alignItems: 'center', paddingVertical: 38, gap: 24 },
  welcomeCopy: { gap: 6 },
  welcomeText: { textAlign: 'center' },
  languageOptions: { alignSelf: 'stretch', gap: 10 },
  authLogoWrap: { width: 126, height: 126, borderRadius: 34, backgroundColor: '#FFF1C9', alignItems: 'center', justifyContent: 'center' },
  authLogo: { width: 112, height: 112 },
  loginBrand: { alignItems: 'center', gap: 6, paddingBottom: 4 },
  loginLogo: { width: 120, height: 96 },

});
