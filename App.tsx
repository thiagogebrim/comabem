import { DefaultCityContext } from './src/circuito-preferences';
import { MapScrollView } from './src/map-gestures';
import { StatusBar } from 'expo-status-bar';

import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';

import { ActivityIndicator, BackHandler, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { api, configured, errorMessage, googleLoginEnabled, guestPreview, type AccountRole, type Kind, type Market, type MarketDate, type Opening, type OpeningCategory, type Profile, type VisitFilters } from './src/circuito-api';

import { CategoryBrowser, Explore, EntityDetail, MyBusinesses, MyMarkets, ProfileEditor, ScheduleEditor, VendorAgenda, type AgendaSelection, type ManageMarket, type RosterFilter, type RosterSection } from './src/circuito-markets';

import { readDevicePoint } from './src/circuito-location';

import { OpeningEditor, ParticipationHub } from './src/circuito-participation';

import { CityField, openUrl, Panel, PhoneField, type RenderPage } from './src/circuito-ui';

import { normalizePhone, type Account, type City } from './src/model';

import { Button, color, Empty, ErrorText, Field, Icon, IconButton, SectionHeading, Sheet, styles as ui, type IconName } from './src/ui';

type Tab = 'explore' | 'markets' | 'account' | 'calendar' | 'ads';
type RosterPage = { type: 'roster'; kind: 'market'; id: string; section: RosterSection; filter?: RosterFilter };
type Navigation = { tab: Tab; stacks: Partial<Record<Tab, Page[]>> };

type Page =

  | { type: 'detail'; kind: Kind; id: string }

  | RosterPage

  | { type: 'profile'; kind: Kind; profile?: Profile }

  | { type: 'schedule' | 'date'; market: Market; date?: MarketDate }

  | { type: 'opening'; date: Pick<MarketDate, 'id' | 'day'>; marketId: string; marketName: string; opening?: Opening; specificDateOnly?: boolean; initialCategory?: OpeningCategory }

  | { type: 'participations'; marketId: string; section: 'openings' | 'entries'; listingId?: string; listingDay?: string }
  | { type: 'categories' | 'businesses' };

const tabs: { id: Tab; label: string; icon: IconName; role?: AccountRole }[] = [
  { id: 'explore', label: 'Feiras', icon: 'map-marker-radius-outline' },
  { id: 'ads', label: 'Anúncios', icon: 'bullhorn-outline', role: 'vendor' },
  { id: 'calendar', label: 'Agenda', icon: 'calendar-month-outline', role: 'vendor' },
  { id: 'markets', label: 'Minhas feiras', icon: 'storefront-outline', role: 'admin' },
  { id: 'account', label: 'Conta', icon: 'account-circle-outline' },
];
const homeTab: Record<AccountRole, Tab> = { admin: 'markets', vendor: 'calendar', consumer: 'explore' };
const tabTitles: Record<Tab, string> = {
  explore: 'Feiras próximas', ads: 'Anúncios', calendar: 'Agenda', markets: 'Minhas feiras', account: 'Minha conta',
};

const roles: { id: AccountRole; label: string; description: string; icon: IconName }[] = [

  { id: 'vendor', label: 'Expositor', description: 'Cadastre lojas e inscreva seus negócios nas vagas das feiras.', icon: 'storefront-outline' },

  { id: 'admin', label: 'Organizador de feira', description: 'Cadastre feiras, publique vagas e administre o elenco.', icon: 'calendar-check-outline' },

  { id: 'consumer', label: 'Consumidor', description: 'Explore feiras e conheça os expositores.', icon: 'map-marker-radius-outline' },

];

function currentPageTitle(tab: Tab, page: Page | undefined, role: AccountRole | null | undefined): string {
  if (!page) return tabTitles[tab];
  switch (page.type) {
    case 'detail': return page.kind === 'market' ? 'Feira' : 'Perfil do expositor';
    case 'roster':
      return { overview: 'Gerenciar feira', dates: 'Datas da feira', exhibitors: 'Expositores' }[page.section];
    case 'profile':
      if (page.kind === 'market') return page.profile ? 'Editar feira' : 'Cadastrar feira';
      return page.profile ? 'Editar expositor' : 'Cadastrar expositor';
    case 'schedule': return 'Agenda semanal';
    case 'date': return page.date ? 'Editar data da feira' : 'Nova data da feira';
    case 'opening': return page.opening ? 'Editar vaga' : 'Criar vaga para expositor';
    case 'participations': return page.listingId ? 'Vaga' : page.section === 'openings' || role === 'vendor' ? 'Anúncios' : 'Expositores';
    case 'categories': return 'Categorias';
    case 'businesses': return 'Meus negócios';
  }
}

function initialProfilePages(): Page[] {
  if (!configured || Platform.OS !== 'web' || typeof window === 'undefined') return [];
  const params = new URLSearchParams(window.location.search);
  const kind = params.get('profile');
  const id = params.get('id');
  return (kind === 'market' || kind === 'vendor') && id && /^[0-9a-f-]{36}$/i.test(id)
    ? [{ type: 'detail', kind, id }] : [];
}

export default function App() {

  return <SafeAreaProvider><ComaBem /></SafeAreaProvider>;

}

function ComaBem() {

  const [account, setAccount] = useState<Account | null>(null);

  const [ready, setReady] = useState(false);

  const [navigation, setNavigation] = useState<Navigation>(() => ({ tab: 'explore', stacks: { explore: initialProfilePages() } }));
  const [marketDates, setMarketDates] = useState<Record<string, { id?: string; day?: string }>>({});
  const [agendaSelection, setAgendaSelection] = useState<AgendaSelection>({ status: 'roster' });

  const [modal, setModal] = useState<'login' | 'delete' | 'role'>();

  const [role, setRole] = useState<AccountRole | null>();

  const [roleError, setRoleError] = useState('');

  const [roleAttempt, setRoleAttempt] = useState(0);

  const [defaultCity, setDefaultCity] = useState<City>();
  const [filters, setFilters] = useState<VisitFilters>({ radius: 50 });

  const [locating, setLocating] = useState(false);

  const [locationError, setLocationError] = useState('');

  const locationStarted = useRef(false);

  const locationRequest = useRef(0);

  const [revision, setRevision] = useState(0);

  const [notice, setNotice] = useState('');

  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  const accountId = useRef<string | undefined>(undefined);

  const { tab, stacks } = navigation;
  const stack = stacks[tab] ?? [];
  const page = stack.at(-1);
  const registeringProfile = page?.type === 'profile' && !page.profile;
  const editing = page?.type === 'profile' || page?.type === 'schedule' || page?.type === 'date' || page?.type === 'opening';

  const needsRole = !!account && !role;
  const showHeader = configured && ready && !needsRole;
  const showNavigation = showHeader && !editing;

  const exploreVisible = configured && ready && !needsRole && tab === 'explore' && !page;

  const locate = useCallback(async () => {

    locationStarted.current = true;

    const request = ++locationRequest.current;

    setLocationError('');

    setLocating(true);

    try {

      const point = await readDevicePoint();

      if (request === locationRequest.current) setFilters(current => ({ ...current, city: undefined, point }));

    } catch (failure) {

      if (request === locationRequest.current) setLocationError(failure instanceof Error ? failure.message : 'Escolha uma cidade para encontrar feiras.');

    } finally {

      if (request === locationRequest.current) setLocating(false);

    }

  }, []);

  useEffect(() => {

    if (exploreVisible && role !== 'vendor' && !filters.city && !locationStarted.current) void locate();

  }, [exploreVisible, role, locate, filters.city]);

  function chooseCity(city?: City) {

    ++locationRequest.current;

    setLocating(false);

    setLocationError('');

    setFilters(current => ({ ...current, city, point: undefined }));

  }

  useEffect(() => {
    function showLoginError(message: string) {
      setNotice(message);
      setNavigation({ tab: 'account', stacks: {} });
      setModal('login');
    }

    return api.subscribe(current => {
      if (accountId.current !== current?.id) {

        const previousAccount = accountId.current;
        accountId.current = current?.id;

        setRole(undefined);
        setMarketDates({});
        setAgendaSelection({ status: 'roster' });
        setDefaultCity(undefined);
        setFilters({ radius: 50 });

        setRoleError('');

        if (!current || previousAccount) setNavigation({ tab: 'explore', stacks: {} });

        setRevision(value => value + 1);
      }

      setAccount(current);
      setReady(true);
      const message = api.consumeOAuthError();
      if (message) showLoginError(message);
    }, error => showLoginError(errorMessage(error)));
  }, []);

  const signedInId = account?.id;

  useEffect(() => {

    if (!signedInId) return;

    let active = true;

    api.accountProfile().then(value => {
      if (!active) return;
      const activeRole = value.name && value.phone ? value.role : null;
      setRole(activeRole);
      setDefaultCity(value.city ?? undefined);
      if (value.city) chooseCity(value.city);
      if (activeRole) setNavigation(current => current.stacks[current.tab]?.length
        ? current : { ...current, tab: homeTab[activeRole] });
    })

      .catch(async failure => {
        if (!active) return;
        const message = failure && typeof failure === 'object' && 'message' in failure ? String(failure.message) : '';
        const code = failure && typeof failure === 'object' && 'code' in failure ? String(failure.code) : '';
        if (message === 'account_unavailable' || code === 'PGRST301' || code === 'PGRST303') {
          await api.clearSession();
          if (accountId.current === signedInId) {
            setAccount(null);
            setRole(undefined);
            setNavigation({ tab: 'account', stacks: {} });
            setRoleError('');
            setNotice('Sua sessão expirou. Entre novamente com seu e-mail.');
          }
          return;
        }
        setRoleError(errorMessage(failure));
      });

    return () => { active = false; };

  }, [signedInId, roleAttempt]);

  useEffect(() => {
    if (role !== 'vendor') return;
    let active = true;
    api.mine().then(profiles => {
      if (active && profiles.vendors[0]) {
        const city = profiles.vendors[0].city;
        setDefaultCity(value => value ?? city);
        setFilters(value => value.city || value.point ? value : {...value, city});
      }
    }).catch(() => {});
    return () => {active=false;};
  }, [role, revision]);
  const setStack = useCallback((update: (pages: Page[]) => Page[]) => {
    setNavigation(current => ({
      ...current,
      stacks: { ...current.stacks, [current.tab]: update(current.stacks[current.tab] ?? []) },
    }));
  }, []);
  const back = useCallback(() => setStack(values => values.slice(0, -1)), [setStack]);
  const scrollToTop = useCallback(() => scroll.current?.scrollTo({ y: 0, animated: false }), []);

  useEffect(() => {

    if (!stack.length || registeringProfile) return;

    const listener = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; });

    return () => listener.remove();

  }, [back, stack.length, registeringProfile]);

  useEffect(scrollToTop, [scrollToTop, tab, page]);

  function push(next: Page) { setNotice(''); setStack(value => [...value, next]); }

  function open(kind: Kind, id: string) { push({ type: 'detail', kind, id }); }

  function showRoster(id: string, dateId?: string, filter?: RosterFilter) {
    if (dateId) setMarketDates(current => ({ ...current, [id]: { id: dateId } }));
    push({ type: 'roster', kind: 'market', id, section: 'exhibitors', filter });
  }

  function openMarketManager(id: string, pendingDay?: string) {
    if (pendingDay) setMarketDates(current => ({ ...current, [id]: { day: pendingDay } }));
    push({ type: 'roster', kind: 'market', id, section: pendingDay ? 'exhibitors' : 'overview',
      filter: pendingDay ? { status: 'applied' } : undefined });
  }

  function updateRoster(filter: RosterFilter) {
    setStack(pages => {
      const active = pages.at(-1);
      return active?.type === 'roster' ? [...pages.slice(0, -1), { ...active, filter }] : pages;
    });
  }

  const manageMarket: ManageMarket = (action, market, date, specificDateOnly, initialCategory) => {
    if (action === 'opening' && date) push({ type: 'opening', date, marketId: market.id, marketName: market.name, specificDateOnly, initialCategory });
    else if (action !== 'opening') push({ type: action, market, date });
  };

  useEffect(() => {
    if (!ready || !configured || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const kind = params.get('profile');
    const id = params.get('id');
    if ((kind === 'market' || kind === 'vendor') && id && /^[0-9a-f-]{36}$/i.test(id)) {
      const url = new URL(window.location.href);
      url.searchParams.delete('profile');
      url.searchParams.delete('id');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
  }, [ready]);

  function changeTab(next: Tab) {
    setNotice('');
    setNavigation(current => current.tab === next
      ? { tab: next, stacks: { ...current.stacks, [next]: [] } } : { ...current, tab: next });
  }

  function changed() { setRevision(value => value + 1); }

  function saved(message: string) { changed(); back(); setNotice(message); }

  function login() { setModal('login'); }

  function roleSelected(value: AccountRole, city?: City) {
    setDefaultCity(city);
    chooseCity(city);

    setRole(value);
    setMarketDates({});
    setAgendaSelection({ status: 'roster' });

    setModal(undefined);
    setNotice('');
    setNavigation({ tab: homeTab[value], stacks: {} });

    changed();

  }

  function gated(title: string, text: string) {

    return <><Empty title={title} body={text} /><Button onPress={login}>Entrar ou criar conta</Button></>;

  }

  const activeRoleLabel = role === 'admin' ? 'Organizador' : roles.find(item => item.id === role)?.label;
  const renderPage: RenderPage = (body, header) => <>
    {showHeader && <PageHeader title={header?.title ?? currentPageTitle(tab, page, role)}
      back={header?.back ?? (page && <IconButton name="arrow-left" label="Voltar" onPress={back} />)}
      roleLabel={showNavigation ? activeRoleLabel : undefined} switchRole={() => setModal('role')} />}
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <MapScrollView ref={scroll} keyboardShouldPersistTaps="handled" style={styles.flex}
        contentContainerStyle={[styles.content, page?.type === 'detail' && { paddingHorizontal: 0, paddingTop: 0 }]}>
        {!!notice && <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text>}
        {body}
      </MapScrollView>
    </KeyboardAvoidingView>
  </>;

  function participations(marketId?: string, section?: 'openings' | 'entries', listingId?: string, listingDay?: string) {

    return account ? <ParticipationHub key={(listingId ?? marketId ?? 'all') + '/' + (section ?? 'entries')} marketId={marketId} initialSection={section} vendorMode={role === 'vendor'}

      openMarket={id => open('market',id)} openVendor={id => open('vendor',id)} listingId={listingId} listingDay={listingDay} revision={revision} onChange={changed}

      renderPage={renderPage} addVendor={() => push({ type: 'profile', kind: 'vendor' })}
      editOpening={opening => push({ type: 'opening', date: { id: opening.occurrence_id, day: opening.day }, marketId: opening.market_id, marketName: opening.market, opening })} /> :

      renderPage(gated('Participações', 'Entre para gerenciar inscrições, vagas e convites.'));

  }

  function renderScreen() {
    if (!configured) return renderPage(<Empty title="ComaBem ainda não está configurado"
      body="Configure a conexão com o projeto Supabase do ComaBem para abrir a prévia." />);
    if (!ready) return renderPage(<SplashScreen />);
    if (needsRole) return renderPage(roleError ? <>
      <ErrorText>{roleError}</ErrorText>
      <Button variant="secondary" onPress={() => { setRoleError(''); setRoleAttempt(value => value + 1); }}>Tentar novamente</Button>
    </> : role === null ? <RolePicker selected={roleSelected} /> : <ActivityIndicator color={color.green} />);

    if (page?.type === 'detail' || page?.type === 'roster') return renderPage(<EntityDetail key={page.type + page.kind + page.id}
      kind={page.kind} id={page.id} signedIn={!!account} vendorMode={role === 'vendor'} adminMode={role === 'admin'}
      roster={page.type === 'roster' ? {
        section: page.section, dateId: marketDates[page.id]?.id, day: marketDates[page.id]?.day,
        chooseDate: dateId => setMarketDates(current => ({ ...current, [page.id]: { id: dateId } })),
        openSection: section => push({ ...page, section, filter: undefined }),
        details: page.filter ? { filter: page.filter, changeFilter: updateRoster } : undefined,
      } : undefined}
      revision={revision} login={guestPreview ? undefined : login} open={open}
      edit={profile => push({ type: 'profile', kind: page.kind, profile })}
      showRoster={showRoster}
      showListing={(marketId, listingId, listingDay) => push({ type: 'participations', marketId, section: 'openings', listingId, listingDay })}
      showParticipations={(marketId, section) => push({ type: 'participations', marketId, section })}
      manage={manageMarket} changed={changed} />);

    if (page?.type === 'profile') return <ProfileEditor initial={page.profile} kind={page.kind} cancel={back}
      scrollToTop={scrollToTop} renderPage={renderPage} deleted={() => {
        changed();
        const wasMarket = page.kind === 'market';
        setNavigation({ tab: wasMarket ? 'markets' : 'account',
          stacks: wasMarket ? {} : { account: [{ type: 'businesses' }] } });
        setNotice(wasMarket ? 'Feira excluída.' : 'Negócio excluído.');
      }} done={id => {
        changed();
        if (page.profile) { back(); setNotice('Cadastro atualizado.'); }
        else setStack(values => [...values.slice(0, -1), page.kind === 'market'
          ? { type: 'roster', kind: 'market', id, section: 'overview' }
          : { type: 'detail', kind: 'vendor', id }]);
      }} />;

    if (page?.type === 'schedule' || page?.type === 'date') return renderPage(
      <ScheduleEditor market={page.market} date={page.date} repeating={page.type === 'schedule'}
        cancel={back} done={() => saved('Agenda salva.')} />);
    if (page?.type === 'opening') return renderPage(<OpeningEditor date={page.date} marketId={page.marketId}
      marketName={page.marketName} existing={page.opening} specificDateOnly={page.specificDateOnly} initialCategory={page.initialCategory}
      cancel={back} done={() => saved('Vaga salva.')} />);
    if (page?.type === 'participations') return participations(page.marketId, page.section, page.listingId, page.listingDay);
    if (page?.type === 'categories') return renderPage(<CategoryBrowser choose={category => {
      setFilters(current => ({ ...current, category }));
      back();
    }} />);
    if (page?.type === 'businesses' && role === 'vendor') return renderPage(<MyBusinesses revision={revision}
      open={id => open('vendor', id)} add={() => push({ type: 'profile', kind: 'vendor' })} />);

    if (tab === 'markets' && role === 'admin') return renderPage(<MyMarkets revision={revision} manage={openMarketManager}
      add={() => push({ type: 'profile', kind: 'market' })} />);
    if (tab === 'account') return renderPage(<>
      {account ? <Panel>
        <Text style={ui.body}>{account.email}</Text>
        {role === 'vendor' && <Button variant="secondary" icon="storefront-outline"
          onPress={() => push({ type: 'businesses' })}>Meus negócios</Button>}
        <Button variant="secondary" icon="logout" onPress={() => void api.signOut()
          .then(() => setNotice('Você saiu da conta.')).catch(failure => setNotice(errorMessage(failure)))}>Sair da conta</Button>
        <Button variant="danger" icon="delete-outline" onPress={() => setModal('delete')}>Excluir minha conta</Button>
      </Panel> : guestPreview ? <Text style={ui.body}>Nesta prévia pública, você pode explorar feiras e expositores.</Text> :
        <Button onPress={login}>Entrar ou criar conta</Button>}
      {process.env.EXPO_PUBLIC_CIRCUITO_PRIVACY_URL && <Button variant="secondary"
        onPress={() => openUrl(process.env.EXPO_PUBLIC_CIRCUITO_PRIVACY_URL ?? '')}>Política de privacidade</Button>}
    </>);
    if (tab === 'ads' && role === 'vendor') return participations(undefined, 'openings');
    if (tab === 'calendar' && role === 'vendor') return renderPage(<VendorAgenda revision={revision}
      selection={agendaSelection} select={setAgendaSelection}
      add={() => push({ type: 'profile', kind: 'vendor' })}
      listing={(marketId, listingId, listingDay) => push({ type: 'participations', marketId, listingId, listingDay, section: 'entries' })} />);

    return renderPage(<Explore open={open} openCategories={() => push({ type: 'categories' })} filters={filters}
      change={setFilters} chooseCity={chooseCity} locate={locate} locating={locating} locationError={locationError} revision={revision} />);
  }

  return <DefaultCityContext.Provider value={defaultCity}><SafeAreaView style={styles.safe}>

    <Image source={require('./assets/comabem-background.png')} resizeMode="stretch" pointerEvents="none"
      accessible={false} style={[StyleSheet.absoluteFill, { width: '100%', height: '100%' }]} />

    <StatusBar style="dark" />

    {renderScreen()}

    {showNavigation && <View accessibilityRole="tablist" accessibilityLabel="Menu principal" style={styles.nav}>
      {tabs.filter(item => !item.role || item.role === role).map(item => <Pressable key={item.id} accessibilityRole="tab" accessibilityLabel={item.label}

      aria-selected={tab === item.id} onPress={() => changeTab(item.id)} style={styles.navItem}>

      <View style={[styles.navIcon, tab === item.id && styles.navIconActive]}><Icon name={item.icon} size={23} tint={tab === item.id ? color.green : color.muted} /></View>

      <Text style={[styles.navLabel, tab === item.id && { fontWeight: '800', color: color.green }]}>{item.label}</Text>

    </Pressable>)}</View>}

    {modal === 'login' && <Login close={() => setModal(undefined)} />}

    {modal === 'role' && <Sheet title="Trocar de perfil" onClose={() => setModal(undefined)}>

      <RolePicker current={role ?? undefined} selected={roleSelected} cityChanged={city => { setDefaultCity(city); chooseCity(city); }} />

    </Sheet>}

    {modal === 'delete' && <DeleteAccount close={() => setModal(undefined)} deleted={() => {

      setModal(undefined); setNavigation({ tab: 'explore', stacks: {} }); setNotice('Conta excluída.');

    }} />}

  </SafeAreaView></DefaultCityContext.Provider>;

}

function PageHeader({ title, back, roleLabel, switchRole }: {
  title: string; back?: ReactNode; roleLabel?: string; switchRole: () => void;
}) {
  const { width } = useWindowDimensions();
  const compact = width < 520;
  const compactBack = compact && !!back;
  return <View testID="page-header" style={[styles.roleBar, compact && styles.compactRoleBar]}>
    {!compactBack && <Text allowFontScaling={false} style={[styles.brand, compact && styles.compactBrand]}>
      Coma<Text style={styles.brandAccent}>Bem</Text>
    </Text>}
    <View style={[styles.pageTitleGroup, compactBack && styles.pageTitleLeading]}>
      {back}
      <Text accessibilityRole="header" accessibilityLabel={title} numberOfLines={2}
        style={[styles.pageTitle, compact && styles.compactPageTitle, compactBack && styles.pageTitleLeft]}>
        {title}
      </Text>
    </View>
    {roleLabel && <Pressable accessibilityRole="button" accessibilityLabel={'Trocar de perfil. Perfil ativo: ' + roleLabel}
      onPress={switchRole} style={({ pressed }) => [styles.roleButton, compact && styles.compactRoleButton, pressed && ui.pressed]}>
      <Text numberOfLines={1} style={[styles.roleLabel, compact && styles.compactRoleLabel]}>{roleLabel}</Text>
      <Icon name="chevron-down" size={compact ? 15 : 18} tint={color.green} />
    </Pressable>}
  </View>;
}

function SplashScreen() {
  return <View style={styles.splash}>
    <View style={styles.splashBlue} />
    <View style={styles.splashOrange} />
    <Image source={require('./assets/comabem-artwork.png')} resizeMode="contain" accessibilityLabel="ComaBem" style={styles.splashLogo} />
    <Text style={styles.splashTitle}>Descubra o melhor das feiras perto de você</Text>
    <ActivityIndicator color={color.green} size="large" />
  </View>;
}

function RolePicker({ current, selected, cityChanged }: { current?: AccountRole; selected: (role: AccountRole, city?: City) => void; cityChanged?: (city?: City) => void }) {

  const [city, setCity] = useState<City>();
  const [name, setName] = useState('');

  const [phone, setPhone] = useState('');

  useEffect(() => {

    let active = true;

    api.accountProfile().then(profile => {

      if (active) { setName(profile.name ?? ''); setPhone(profile.phone ?? ''); setCity(profile.city ?? undefined); }

    }).catch(() => {});

    return () => { active = false; };

  }, []);

  const [pending, setPending] = useState<AccountRole>();

  const [error, setError] = useState('');
  const [savingCity, setSavingCity] = useState(false);
  const [citySaved, setCitySaved] = useState(false);

  async function changeDefaultCity(next?: City) {
    if (savingCity || pending) return;
    setCity(next);
    setCitySaved(false);
    if (!current) return;
    setSavingCity(true);
    setError('');
    try {
      await api.saveDefaultCity(next);
      cityChanged?.(next);
      setCitySaved(true);
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setSavingCity(false); }
  }

  async function choose(role: AccountRole) {

    if (pending || savingCity) return;

    const normalized = normalizePhone(phone);

    if (name.trim().length < 2 || !normalized) return setError('Informe seu nome e telefone brasileiro com DDD.');

    setPending(role);

    setError('');

    try { await api.saveAccountProfile(role, name.trim(), normalized, city); selected(role, city); }

    catch (failure) { setError(errorMessage(failure)); }

    finally { setPending(undefined); }

  }

  return <>

    {!current && <View style={styles.authHero}>
      <View style={styles.authLogoWrap}><Image source={require('./assets/comabem-artwork.png')} resizeMode="contain" accessibilityLabel="ComaBem" style={styles.authLogo} /></View>
      <Text accessibilityRole="header" style={[ui.heading, { textAlign: 'center' }]}>Como você quer usar o ComaBem?</Text>
      <Text style={[ui.body, { textAlign: 'center' }]}>Feiras, sabores e oportunidades em um só lugar.</Text>
    </View>}

    <Text style={ui.body}>Você pode trocar de perfil no topo da tela.</Text>

    <Field label="Seu nome" icon="account-outline" value={name} onChangeText={setName} />

    <PhoneField value={phone} onChange={setPhone} />
    <CityField city={city} optional onChange={next => void changeDefaultCity(next)} />
    {savingCity && <Text accessibilityLiveRegion="polite" style={ui.small}>Salvando cidade...</Text>}
    {citySaved && <Text accessibilityLiveRegion="polite" style={ui.small}>Cidade padrão salva.</Text>}

    <SectionHeading>Perfil de acesso</SectionHeading>
    {roles.map(item => <Panel key={item.id}>

      <Button icon={item.icon} variant={item.id === current ? 'primary' : 'secondary'} busy={pending === item.id}

        disabled={!!pending || savingCity} onPress={() => void choose(item.id)}>{item.label}</Button>

      <Text style={ui.body}>{item.description}</Text>

    </Panel>)}

    <ErrorText>{error}</ErrorText>

  </>;

}

function Login({ close }: { close: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function google() {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await api.signInWithGoogle();
      if (Platform.OS === 'android') close();
    }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  return <Sheet title="Entrar no ComaBem" onClose={() => { if (!busy) close(); }}>
    <View style={styles.loginBrand}>
      <Image source={require('./assets/comabem-artwork.png')} resizeMode="contain" accessibilityLabel="ComaBem" style={styles.loginLogo} />
      <Text style={ui.body}>Descubra o que está acontecendo nas feiras perto de você.</Text>
    </View>
    {googleLoginEnabled ? <>
      <Text style={ui.body}>Use sua conta Google para entrar ou criar uma conta no ComaBem.</Text>
      <Button variant="secondary" icon="google" busy={busy} onPress={() => void google()}>Continuar com Google</Button>
    </> : <Text style={ui.body}>Entre com Google na versão web do ComaBem.</Text>}
    <ErrorText>{error}</ErrorText>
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

  return <Sheet title="Excluir sua conta?" onClose={() => { if (!busy) close(); }}>

    <Text style={ui.body}>Sua conta, feiras, cadastros e participações serão excluídos permanentemente.</Text>

    <ErrorText>{error}</ErrorText>

    <Button variant="danger" busy={busy} onPress={() => void remove()}>Confirmar exclusão</Button>

    <Button variant="secondary" disabled={busy} onPress={close}>Cancelar</Button>

  </Sheet>;

}

const styles = StyleSheet.create({

  safe: { flex: 1, backgroundColor: color.paper },

  flex: { flex: 1 },


  roleBar: { width: '100%', maxWidth: 760, alignSelf: 'center', flexDirection: 'row', alignItems: 'center',
    gap: 12, paddingHorizontal: 16, paddingVertical: 6, minHeight: 57, backgroundColor: color.white,
    borderBottomWidth: 1, borderBottomColor: color.border },
  compactRoleBar: { gap: 7, paddingHorizontal: 10 },
  brand: { fontSize: 21, fontWeight: '900', color: color.ink, letterSpacing: -0.8, flexShrink: 0 },
  compactBrand: { fontSize: 18 },
  brandAccent: { color: color.green },
  pageTitleGroup: { flex: 1, minWidth: 0, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  pageTitleLeading: { justifyContent: 'flex-start' },
  pageTitle: { minWidth: 0, flexShrink: 1, fontSize: 21, lineHeight: 25, fontWeight: '800', color: color.ink, textAlign: 'center' },
  compactPageTitle: { fontSize: 17, lineHeight: 21 },
  pageTitleLeft: { textAlign: 'left' },
  roleButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', minHeight: 44, gap: 6,
    maxWidth: '42%', paddingHorizontal: 12, borderRadius: 12, backgroundColor: color.light },
  compactRoleButton: { paddingHorizontal: 8, gap: 4 },
  roleLabel: { color: color.green, fontWeight: '700', flexShrink: 1 },
  compactRoleLabel: { fontSize: 12 },

  content: { width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 30, gap: 14 },

  nav: { borderTopWidth: 1, borderColor: color.border, backgroundColor: color.white, alignSelf: 'center', width: '100%',

    maxWidth: 760, flexDirection: 'row', paddingTop: 7, paddingBottom: 9, shadowColor: color.ink,
    shadowOffset: { width: 0, height: -4 }, shadowOpacity: 0.07, shadowRadius: 12, elevation: 8 },

  navItem: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 58, paddingHorizontal: 2, gap: 2 },

  navIcon: { minWidth: 42, minHeight: 30, alignItems: 'center', justifyContent: 'center', borderRadius: 16 },
  navIconActive: { backgroundColor: color.light },

  navLabel: { color: color.muted, textAlign: 'center', fontSize: 12, lineHeight: 15, fontWeight: '600' },

  notice: { backgroundColor: color.light, color: color.green, padding: 14, borderRadius: 16, fontWeight: '700', borderWidth: 1, borderColor: '#D6E8DC' },
  splash: { minHeight: 560, alignItems: 'center', justifyContent: 'center', gap: 18, overflow: 'hidden', position: 'relative' },
  splashLogo: { width: 210, height: 180 },
  splashTitle: { color: color.ink, fontSize: 18, lineHeight: 25, fontWeight: '700', textAlign: 'center', maxWidth: 280 },
  splashBlue: { position: 'absolute', width: 240, height: 240, borderRadius: 120, backgroundColor: color.green, top: -135, left: -100 },
  splashOrange: { position: 'absolute', width: 210, height: 210, borderRadius: 105, backgroundColor: color.orange, bottom: -120, right: -80 },
  authHero: { alignItems: 'center', gap: 8, paddingVertical: 12 },
  authLogoWrap: { width: 126, height: 126, borderRadius: 34, backgroundColor: '#FFF1C9', alignItems: 'center', justifyContent: 'center' },
  authLogo: { width: 112, height: 112 },
  loginBrand: { alignItems: 'center', gap: 6, paddingBottom: 4 },
  loginLogo: { width: 120, height: 96 },

});

