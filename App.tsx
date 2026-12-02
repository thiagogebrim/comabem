import { DefaultCityContext } from './src/circuito-preferences';
import { StatusBar } from 'expo-status-bar';

import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';

import { ActivityIndicator, BackHandler, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { api, configured, errorMessage, googleLoginEnabled, guestPreview, inbox, type AccountRole, type Category, type Kind, type Market, type MarketDate, type Opening, type Profile, type VisitFilters } from './src/circuito-api';

import { AdminRoster, CategoryBrowser, Dashboard, Explore, EntityDetail, OwnedProfiles, ProfileEditor, ScheduleEditor } from './src/circuito-markets';

import { readDevicePoint } from './src/circuito-location';

import { OpeningEditor, ParticipationHub } from './src/circuito-participation';

import { CityField, openUrl, Panel, PhoneField } from './src/circuito-ui';

import { normalizePhone, type Account, type City } from './src/model';

import { Button, color, Empty, ErrorText, Field, Icon, IconButton, SectionHeading, Sheet, styles as ui, type IconName } from './src/ui';

type Tab = 'explore' | 'participations' | 'profile' | 'account' | 'calendar' | 'ads' | 'roster';

type Page =

  | { type: 'detail'; kind: Kind; id: string }

  | { type: 'roster'; kind: 'market'; id: string; dateId?: string; category?: Category; status?: 'open' | 'confirmed' | 'canceled' | 'applied' }

  | { type: 'profile'; kind: Kind; profile?: Profile }

  | { type: 'schedule' | 'date'; market: Market; date?: MarketDate }

  | { type: 'opening'; date: Pick<MarketDate, 'id' | 'day'>; marketId: string; marketName: string; opening?: Opening; specificDateOnly?: boolean; initialCategory?: Category }

  | { type: 'participations'; marketId: string; section: 'openings' | 'entries'; listingId?: string; listingDay?: string }
  | { type: 'categories' };

const tabs: { id: Tab; label: string; icon: IconName }[] = [

  { id: 'explore', label: 'Feiras próximas', icon: 'map-marker-radius-outline' },

  { id: 'ads', label: 'Anúncios', icon: 'bullhorn-outline' },
  { id: 'calendar', label: 'Calendário', icon: 'calendar-month-outline' },


  { id: 'roster', label: 'Elenco', icon: 'account-group-outline' },
  { id: 'participations', label: 'Expositores', icon: 'storefront-outline' },
  { id: 'profile', label: 'Meu perfil', icon: 'storefront-outline' },

  { id: 'account', label: 'Minha conta', icon: 'account-circle-outline' },

];

const roles: { id: AccountRole; label: string; description: string; icon: IconName }[] = [

  { id: 'vendor', label: 'Expositor', description: 'Cadastre lojas e inscreva seus negócios nas vagas das feiras.', icon: 'storefront-outline' },

  { id: 'admin', label: 'Organizador de feira', description: 'Cadastre feiras, publique vagas e administre o elenco.', icon: 'calendar-check-outline' },

  { id: 'consumer', label: 'Consumidor', description: 'Explore feiras e conheça os expositores.', icon: 'map-marker-radius-outline' },

];

export default function App() {

  return <SafeAreaProvider><ComaBem /></SafeAreaProvider>;

}

function ComaBem() {

  const [account, setAccount] = useState<Account | null>(null);

  const [ready, setReady] = useState(false);

  const [tab, setTab] = useState<Tab>('explore');

  const [stack, setStack] = useState<Page[]>([]);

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

  const page = stack.at(-1);

  const needsRole = !!account && !role;

  const canParticipate = role === 'admin' || role === 'vendor';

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

    if (exploreVisible && !canParticipate && !filters.city && !locationStarted.current) void locate();

  }, [exploreVisible, canParticipate, locate, filters.city]);

  function chooseCity(city?: City) {

    ++locationRequest.current;

    setLocating(false);

    setLocationError('');

    setFilters(current => ({ ...current, city, point: undefined }));

  }

  useEffect(() => api.subscribe(current => {

    if (accountId.current !== current?.id) {

      accountId.current = current?.id;

      setRole(undefined);
      setDefaultCity(undefined);
      setFilters({ radius: 50 });

      setRoleError('');

      if (!current) { setStack([]); setTab('explore'); }

      setRevision(value => value + 1);

    }

    setAccount(current);

    setReady(true);
    const message = api.consumeOAuthError();
    if (message) { setNotice(message); setTab('account'); setModal('login'); }

  }), []);

  const signedInId = account?.id;

  useEffect(() => {

    if (!signedInId) return;

    let active = true;

    api.accountProfile().then(value => { if (active) { setRole(value.name && value.phone ? value.role : null); setDefaultCity(value.city ?? undefined); if (value.city) chooseCity(value.city); } })

      .catch(async failure => {
        if (!active) return;
        const message = failure && typeof failure === 'object' && 'message' in failure ? String(failure.message) : '';
        const code = failure && typeof failure === 'object' && 'code' in failure ? String(failure.code) : '';
        if (message === 'account_unavailable' || code === 'PGRST301' || code === 'PGRST303') {
          await api.clearSession();
          if (accountId.current === signedInId) {
            setAccount(null);
            setRole(undefined);
            setStack([]);
            setTab('account');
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
  const back = useCallback(() => setStack(values => values.slice(0, -1)), []);

  useEffect(() => {

    if (!stack.length) return;

    const listener = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; });

    return () => listener.remove();

  }, [back, stack.length]);

  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [tab, page]);

  function push(next: Page) { setNotice(''); setStack(value => [...value, next]); }

  function open(kind: Kind, id: string) { push({ type: 'detail', kind, id }); }

  useEffect(() => {
    if (!ready || !configured || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const kind = params.get('profile');
    const id = params.get('id');
    if ((kind === 'market' || kind === 'vendor') && id && /^[0-9a-f-]{36}$/i.test(id)) {
      setStack([{ type: 'detail', kind, id }]);
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, [ready]);

  function changeTab(next: Tab) { setStack([]); setNotice(''); setTab(next); }

  function changed() { setRevision(value => value + 1); }

  function saved(message: string) { changed(); back(); setNotice(message); }

  function login() { setModal('login'); }

  function roleSelected(value: AccountRole, city?: City) {
    setDefaultCity(city);
    chooseCity(city);

    setRole(value);

    setModal(undefined);

    changeTab('explore');

    changed();

  }

  function gated(title: string, text: string) {

    return <><Empty title={title} body={text} /><Button onPress={login}>Entrar ou criar conta</Button></>;

  }

  function participations(marketId?: string, section?: 'openings' | 'entries', listingId?: string, listingDay?: string) {

    return account ? <ParticipationHub key={(listingId ?? marketId ?? 'all') + '/' + (section ?? 'entries')} marketId={marketId} initialSection={section} vendorMode={role === 'vendor'}

      openMarket={id => open('market',id)} openVendor={id => open('vendor',id)} listingId={listingId} listingDay={listingDay} revision={revision} onChange={changed}

      editOpening={opening => push({ type: 'opening', date: { id: opening.occurrence_id, day: opening.day }, marketId: opening.market_id, marketName: opening.market, opening })} /> :

      gated('Participações', 'Entre para gerenciar inscrições, vagas e convites.');

  }

  let screen;

  if (!configured) screen = <Empty title="ComaBem ainda não está configurado"

    body="Configure a conexão com o projeto Supabase do ComaBem para abrir a prévia." />;

  else if (!ready) screen = <SplashScreen />;

  else if (needsRole) screen = roleError ? <>

    <ErrorText>{roleError}</ErrorText>

    <Button variant="secondary" onPress={() => { setRoleError(''); setRoleAttempt(value => value + 1); }}>Tentar novamente</Button>

  </> : role === null ? <RolePicker selected={roleSelected} /> : <ActivityIndicator color={color.green} />;

  else if (page?.type === 'detail' || page?.type === 'roster') screen = <EntityDetail key={page.type + page.kind + page.id}

    kind={page.kind} id={page.id} signedIn={!!account} vendorMode={role === 'vendor'} adminMode={role === 'admin'} rosterOnly={page.type === 'roster'}

    initialDate={page.type === 'roster' ? page.dateId : undefined}
    initialCategory={page.type === 'roster' ? page.category : undefined}
    initialStatus={page.type === 'roster' ? page.status : undefined}

    back={page.type === 'detail' ? back : undefined}

    revision={revision} login={guestPreview ? undefined : login} open={open} edit={profile => push({ type: 'profile', kind: page.kind, profile })}

    showRoster={(id, dateId, category, status) => push({ type: 'roster', kind: 'market', id, dateId, category, status })}

    showListing={(marketId, listingId, listingDay) => push({ type: 'participations', marketId, section: 'openings', listingId, listingDay })}

    showParticipations={(marketId, section) => push({ type: 'participations', marketId, section })}

    manage={(action, market, date, specificDateOnly, initialCategory) => {

      if (action === 'opening' && date) push({ type: 'opening', date, marketId: market.id, marketName: market.name, specificDateOnly, initialCategory });

      else if (action !== 'opening') push({ type: action, market, date });

    }} />;

  else if (page?.type === 'profile') screen = <ProfileEditor initial={page.profile} kind={page.kind} cancel={back} deleted={() => {

    changed();

    changeTab('profile');

    setNotice('Negócio excluído.');

  }} done={id => {

    changed();

    if (page.profile) { back(); setNotice('Cadastro atualizado.'); }

    else setStack(values => [...values.slice(0, -1), { type: 'detail', kind: page.kind, id }]);

  }} />;

  else if (page?.type === 'schedule' || page?.type === 'date') screen = <ScheduleEditor market={page.market} date={page.date}

    repeating={page.type === 'schedule'} cancel={back} done={() => saved('Agenda salva.')} />;

  else if (page?.type === 'opening') screen = <OpeningEditor date={page.date} marketId={page.marketId} marketName={page.marketName} existing={page.opening} specificDateOnly={page.specificDateOnly} initialCategory={page.initialCategory}

    cancel={back} done={() => saved('Vaga salva.')} />;

  else if (page?.type === 'participations') screen = participations(page.marketId, page.section, page.listingId, page.listingDay);

  else if (page?.type === 'categories') screen = <CategoryBrowser choose={category => {
    setFilters(current => ({ ...current, category }));
    back();
  }} />;

  else if (tab === 'profile' && canParticipate) screen = <OwnedProfiles key={role} kind={role === 'admin' ? 'market' : 'vendor'} revision={revision} open={open}

    edit={kind => push({ type: 'profile', kind })} />;

  else if (tab === 'roster' && role === 'admin') screen = <AdminRoster revision={revision} add={() => push({ type: 'profile', kind: 'market' })}
    renderRoster={id => <EntityDetail key={id} kind="market" id={id} signedIn={!!account} rosterOnly revision={revision}
      open={open} edit={profile => push({ type: 'profile', kind: 'market', profile })}
      showRoster={(marketId, dateId, category, status) => push({ type: 'roster', kind: 'market', id: marketId, dateId, category, status })}
      showListing={(marketId, listingId, listingDay) => push({ type: 'participations', marketId, section: 'openings', listingId, listingDay })}
      showParticipations={(marketId, section) => push({ type: 'participations', marketId, section })}
      manage={(action, market, date, specificDateOnly) => {
        if (action === 'opening' && date) push({ type: 'opening', date, marketId: market.id, marketName: market.name, specificDateOnly });
        else if (action !== 'opening') push({ type: action, market, date });
      }} />} />;
  else if (tab === 'participations' && canParticipate) screen = participations();

  else if (tab === 'account') screen = <>

    <Text accessibilityRole="header" style={ui.heading}>Minha conta</Text>

    {account ? <Panel>

      <Text style={ui.body}>{account.email}</Text>

      <Text style={ui.label}>{roles.find(item => item.id === role)?.label}</Text>

      <Button variant="secondary" onPress={() => setModal('role')}>Trocar de perfil</Button>

      <Button variant="secondary" icon="logout" onPress={() => void api.signOut()

        .then(() => setNotice('Você saiu da conta.')).catch(failure => setNotice(errorMessage(failure)))}>Sair da conta</Button>

      <Button variant="danger" icon="delete-outline" onPress={() => setModal('delete')}>Excluir minha conta</Button>

    </Panel> : guestPreview ? <Text style={ui.body}>Nesta prévia pública, você pode explorar feiras e expositores.</Text> :

      <Button onPress={login}>Entrar ou criar conta</Button>}

    {process.env.EXPO_PUBLIC_CIRCUITO_PRIVACY_URL && <Button variant="secondary"

      onPress={() => openUrl(process.env.EXPO_PUBLIC_CIRCUITO_PRIVACY_URL ?? '')}>Política de privacidade</Button>}

  </>;

  else if (tab === 'ads' && canParticipate) screen = participations(undefined, 'openings');
  else if ((tab === 'explore' || tab === 'calendar') && canParticipate) screen = <Dashboard vendor={role === 'vendor'} revision={revision} open={open} calendarOnly={tab === 'calendar'} calendar={() => changeTab('calendar')}
    nearby={<Explore compact open={open} openCategories={() => push({ type: 'categories' })} filters={filters} change={setFilters}
      chooseCity={chooseCity} locate={locate} locating={locating} locationError={locationError} revision={revision} />}
    add={() => push({ type: 'profile', kind: role === 'vendor' ? 'vendor' : 'market' })}

    listing={(marketId,listingId,listingDay) => push({ type: 'participations',marketId,listingId,listingDay,section: 'entries' })} />;

  else screen = <Explore open={open} openCategories={() => push({ type: 'categories' })} filters={filters} change={setFilters} chooseCity={chooseCity}

    locate={locate} locating={locating} locationError={locationError} revision={revision} />;

  return <DefaultCityContext.Provider value={defaultCity}><SafeAreaView style={styles.safe}>

    <Image source={require('./assets/comabem-background.png')} resizeMode="stretch" pointerEvents="none"
      accessible={false} style={[StyleSheet.absoluteFill, { width: '100%', height: '100%' }]} />

    <StatusBar style="dark" />



    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>

      <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" style={styles.flex}
        contentContainerStyle={[styles.content, page?.type === 'detail' && { paddingHorizontal: 0, paddingTop: 0 }]}>

        {page && !needsRole && page.type !== 'detail' &&
          <IconButton name="arrow-left" label="Voltar" onPress={back} />}

        {!!notice && <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text>}

        {screen}

      </ScrollView>

    </KeyboardAvoidingView>

    {!page && configured && !needsRole && <View style={styles.nav}>{tabs.filter(item =>

      (role === 'admin' || (item.id !== 'roster' && item.id !== 'participations')) && (role === 'vendor' || item.id !== 'calendar') && (canParticipate || item.id !== 'ads') && item.id !== 'profile' && (canParticipate || item.id === 'explore' || item.id === 'account')).map(item => <Pressable key={item.id} accessibilityRole="tab"

      accessibilityState={{ selected: tab === item.id }} onPress={() => changeTab(item.id)} style={styles.navItem}>

      <View style={[styles.navIcon, tab === item.id && styles.navIconActive]}><Icon name={item.icon} size={23} tint={tab === item.id ? color.green : color.muted} /></View>

      <Text style={[styles.navLabel, tab === item.id && { fontWeight: '800', color: color.green }]}>{item.id === 'explore' && canParticipate ? 'Meu painel' : item.label}</Text>

    </Pressable>)}</View>}

    {modal === 'login' && <Login close={() => setModal(undefined)} />}

    {modal === 'role' && <Sheet title="Trocar de perfil" onClose={() => setModal(undefined)}>

      <RolePicker current={role ?? undefined} selected={roleSelected} cityChanged={city => { setDefaultCity(city); chooseCity(city); }} />

    </Sheet>}

    {modal === 'delete' && <DeleteAccount close={() => setModal(undefined)} deleted={() => {

      setModal(undefined); changeTab('explore'); setNotice('Conta excluída.');

    }} />}

  </SafeAreaView></DefaultCityContext.Provider>;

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

    <Text style={ui.body}>Você pode trocar de perfil quando quiser em Minha conta.</Text>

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

  const localInbox = inbox;

  const [email, setEmail] = useState('');

  const [sent, setSent] = useState('');

  const [code, setCode] = useState('');

  const [busy, setBusy] = useState(false);

  const [error, setError] = useState('');

  async function send(resend = false) {

    const address = sent || email.trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return setError('Informe um e-mail válido.');

    if (sent && !resend && code.length !== 6) return setError('Digite os seis dígitos do código.');

    setBusy(true); setError('');

    try {

      if (sent && !resend) { await api.verify(sent, code); close(); }

      else { await api.sendCode(address); setSent(address); setCode(''); }

    } catch (failure) { setError(errorMessage(failure)); }

    finally { setBusy(false); }

  }

  async function google() {
    if (busy) return;
    setBusy(true); setError('');
    try { await api.signInWithGoogle(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  return <Sheet title="Entrar no ComaBem" onClose={() => { if (!busy) close(); }}>

    <View style={styles.loginBrand}>
      <Image source={require('./assets/comabem-artwork.png')} resizeMode="contain" accessibilityLabel="ComaBem" style={styles.loginLogo} />
      <Text style={ui.body}>Descubra o que está acontecendo nas feiras perto de você.</Text>
    </View>

    {googleLoginEnabled && <>
      <Text style={ui.body}>Use sua conta Google para entrar ou criar uma conta no ComaBem.</Text>
      <Button variant="secondary" icon="google" busy={busy} onPress={() => void google()}>Continuar com Google</Button>
    </>}
    {(localInbox || !googleLoginEnabled) && <>
    {googleLoginEnabled && <SectionHeading>Acesso local de desenvolvimento</SectionHeading>}
    {sent ? <>

      <Text style={ui.body}>Informe o código enviado para {sent}.</Text>

      <Field icon="shield-key-outline" label="Código de 6 dígitos" value={code} onChangeText={value => setCode(value.replace(/\D/g, ''))}

        maxLength={6} keyboardType="number-pad" autoComplete="one-time-code" />

    </> : <Field icon="email-outline" label="E-mail" value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email"

      autoCapitalize="none" autoCorrect={false} />}

    <Button busy={busy} onPress={() => void send()}>{sent ? 'Confirmar código' : 'Enviar código'}</Button>

    {sent && <>

      {localInbox && <Button variant="secondary" onPress={() => openUrl(localInbox)}>Abrir caixa de entrada local</Button>}

      <Button variant="secondary" disabled={busy} onPress={() => void send(true)}>Reenviar código</Button>

      <Button variant="secondary" disabled={busy} onPress={() => { setSent(''); setError(''); }}>Trocar e-mail</Button>

    </>}
    </>}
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


  brandIcon: { width: 42, height: 42, borderRadius: 13 },

  brand: { fontSize: 27, fontWeight: '900', color: color.green, letterSpacing: -0.8 },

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

