import { useDefaultCity } from './circuito-preferences';
import { useCallback, useEffect, useState, type ReactNode } from 'react';

import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { api, categories, errorMessage, type Category, type DateRosterListing, type Kind, type Market, type MarketDate, type Profile,

  type ProfileDraft, type Vendor, type VendorAppearance, type VisitFilters } from './circuito-api';

import { categoryIcons, categoryKeys, CategoryField, CategoryTags, CityField, dateAndTime, EntityCard, feeLabel, FormActions, NetworkState, openUrl, Panel, PhoneField, PhotoStrip,

  ProfileSummary, styles as circuit, time, today, useResource, validTime } from './circuito-ui';

import { DateField } from './calendar';

import { MapPicker } from './map';

import { instagramUrl, normalizeInstagram, normalizePhone, type City, type Point, mapsUrl } from './model';

import { chooseAvatar, PhotoField } from './photos';

import { PendingApprovalTag, StatusTag } from './circuito-participation';

import { Avatar, Button, Chip, color, Empty, ErrorText, Field, Icon, IconButton, PickerField, SectionHeading, Sheet, styles as ui } from './ui';

type OpenEntity = (kind: Kind, id: string) => void;

const marketPoint = (market: Market): Point | null => market.lat != null && market.lng != null

  ? { lat: market.lat, lng: market.lng } : null;

export function Explore({ open, filters, change, chooseCity, locate, locating, locationError, revision, compact = false }: {

  open: OpenEntity; filters: VisitFilters; change: (update: (current: VisitFilters) => VisitFilters) => void;

  compact?: boolean;
  chooseCity: (city?: City) => void; locate: () => Promise<void>; locating: boolean; locationError: string; revision: number;

}) {

  const [view, setView] = useState<'list' | 'map'>('list');

  const [filtering, setFiltering] = useState(false);

  const [pageError, setPageError] = useState('');

  const [extra, setExtra] = useState<{ key: string; markets: Market[]; more: boolean }>();

  const [moreBusy, setMoreBusy] = useState(false);

  const key = JSON.stringify(filters) + '/' + revision;

  const load = useCallback(() => api.markets(filters), [filters]);

  const result = useResource(load, revision);

  const matches = [...(result.value ?? []), ...(extra?.key === key ? extra.markets : [])];

  const more = extra?.key === key ? extra.more : result.value?.length === 30;

  const centerCity = filters.city ?? matches[0]?.city;

  const markers = matches.flatMap(market => market.pin_lat != null && market.pin_lng != null ? [{

    id: market.id, name: market.name, point: { lat: market.pin_lat, lng: market.pin_lng }, onPress: () => open('market', market.id),

  }] : []);

  async function loadMore() {

    setMoreBusy(true);

    setPageError('');

    try {

      const next = await api.markets(filters, matches.length);

      setExtra(previous => ({ key, markets: [...(previous?.key === key ? previous.markets : []), ...next], more: next.length === 30 }));

    } catch (failure) { setPageError(errorMessage(failure)); }

    finally { setMoreBusy(false); }

  }

  return <>

    {compact ? <View style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={ui.sectionTitle}>Feiras próximas</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0 }}><CityField city={filters.city} optional onChange={chooseCity} /></View>
        {locating ? <ActivityIndicator accessibilityLabel="Obtendo localização" color={color.green} /> :
          <IconButton name="crosshairs-gps" label="Usar minha localização" onPress={() => void locate()} />}
      </View>
      <ErrorText>{locationError}</ErrorText>
    </View> : <Panel>

      <View style={brandStyles.hero}>

        <View style={brandStyles.heroText}>

          <Text accessibilityRole="header" style={ui.heading}>Feiras próximas</Text>

          <Text style={ui.body}>Encontre feiras, expositores e atrações no Brasil.</Text>

        </View>

        <Image source={require('../assets/comabem-logo.png')} accessible={false} resizeMode="contain" style={brandStyles.heroLogo} />

      </View>

      <CityField city={filters.city} optional onChange={chooseCity} />

      <Button variant="secondary" icon="crosshairs-gps" busy={locating} onPress={() => void locate()}>

        {filters.point ? 'Atualizar minha localização' : 'Usar minha localização'}

      </Button>

      {filters.point && <Text accessibilityLiveRegion="polite" style={ui.small}>Usando sua localização atual.</Text>}

      <ErrorText>{locationError}</ErrorText>

    </Panel>}

    <View style={circuit.row}>

      <Chip label="Lista" icon="format-list-bulleted" selected={view === 'list'} onPress={() => setView('list')} />

      <Chip label="Mapa" icon="map-outline" selected={view === 'map'} onPress={() => setView('map')} />

      <Chip label="Filtros" icon="tune-variant" selected={!!(filters.day || filters.category || filters.radius !== 50)}

        onPress={() => setFiltering(true)} />

    </View>

    {filtering && <ExploreFilters filters={filters} onClose={() => setFiltering(false)}

      apply={({ day, category, radius }) => {

        change(current => ({ ...current, day, category, radius }));

        setFiltering(false);

      }} />}

    <NetworkState {...result} retry={result.reload} />

    {!result.loading && !result.error && matches.length === 0 && <Empty title="Nenhuma feira encontrada"

      body="Escolha outra cidade, data ou categoria." />}

    {view === 'map' && centerCity && markers.length > 0 && <MapPicker key={key} city={centerCity} point={filters.point ?? null} markers={markers} />}

    {view === 'map' && matches.length > 0 && markers.length === 0 && <Text style={ui.body}>As feiras encontradas ainda não têm pontos no mapa.</Text>}

    {matches.map(market => <EntityCard key={market.id} item={market} onPress={() => open('market', market.id)}

      subtitle={(market.next_day ? dateAndTime(market.next_day, market.starts ?? '', market.ends ?? '') : '') +

        (market.distance != null ? ' · ' + market.distance.toLocaleString('pt-BR') + ' km' : '')} />)}

    {more && <Button variant="secondary" busy={moreBusy} onPress={() => void loadMore()}>Ver mais feiras</Button>}

    <ErrorText>{pageError}</ErrorText>

  </>;

}

const brandStyles = StyleSheet.create({

  hero: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',

    gap: 8, padding: 10, borderRadius: 12, backgroundColor: color.brandCream },

  heroText: { flexGrow: 1, flexShrink: 1, flexBasis: 145, gap: 6 },

  heroLogo: { width: 132, height: 132, borderRadius: 12 },

});

function ExploreFilters({ filters, apply, onClose }: { filters: VisitFilters; apply: (filters: VisitFilters) => void; onClose: () => void }) {

  const [draft, setDraft] = useState(filters);

  return <Panel><Text accessibilityRole="header" style={ui.sectionTitle}>Filtros das feiras</Text>

    <DateField label="Data da feira" value={draft.day ?? ''} min={today()} optional onChange={day => setDraft({ ...draft, day })} />

    <CategoryField value={draft.category} optional onChange={category => setDraft({ ...draft, category })} />

    <Text style={ui.label}>Distância máxima</Text>

    <View style={circuit.row}>{[10, 25, 50, 100, 200].map(radius => <Chip key={radius} label={radius + ' km'}

      selected={draft.radius === radius} onPress={() => setDraft({ ...draft, radius })} />)}</View>

    <Button onPress={() => apply(draft)}>Aplicar filtros</Button>

    <Button variant="secondary" onPress={onClose}>Fechar filtros</Button>

  </Panel>;

}

export function OwnedProfiles({ revision, open, edit, kind }: {

  revision: number; open: OpenEntity; edit: (kind: Kind) => void; kind: Kind;

}) {

  const load = useCallback(() => api.mine(), []);

  const result = useResource(load, revision);

  return <>

    <Text accessibilityRole="header" style={ui.heading}>Meu perfil</Text>

    <NetworkState {...result} retry={result.reload} />

    {result.value && kind === 'market' && <>

      <SectionHeading>Minhas feiras</SectionHeading>

      {result.value.markets.map(market => <EntityCard key={market.id} item={market} subtitle={market.published ? 'Publicada' : 'Rascunho'}

        onPress={() => open('market', market.id)} />)}

      <Button variant="secondary" icon="plus" onPress={() => edit('market')}>Cadastrar feira</Button>

    </>}

    {result.value && kind === 'vendor' && <>

      <SectionHeading>Meus negócios expositores</SectionHeading>

      {result.value.vendors.map(vendor => <EntityCard key={vendor.id} item={vendor} subtitle={vendor.published ? 'Disponível' : 'Rascunho'}

        onPress={() => open('vendor', vendor.id)} />)}

      <Button variant="secondary" icon="plus" onPress={() => edit('vendor')}>Cadastrar expositor</Button>

    </>}

  </>;

}

export function AdminRoster({ revision, renderRoster, add }: {
  revision: number; renderRoster: (id: string) => ReactNode; add: () => void;
}) {
  const load = useCallback(() => api.mine(), []);
  const result = useResource(load, revision);
  const [selected, setSelected] = useState<string>();
  const [choosing, setChoosing] = useState(false);
  const markets = result.value?.markets ?? [];
  const market = markets.find(item => item.id === selected) ?? markets[0];
  return <>
    <NetworkState {...result} retry={result.reload} />
    {market && <PickerField icon="storefront-outline" value={market.name} expanded={choosing} onPress={() => setChoosing(true)} />}
    {choosing && <Sheet title="Escolher feira" onClose={() => setChoosing(false)}>
      {markets.map(item => <Button key={item.id} variant="secondary" onPress={() => { setSelected(item.id); setChoosing(false); }}>{item.name}</Button>)}
    </Sheet>}
    {market ? renderRoster(market.id) : result.value && <><Empty title="Nenhuma feira cadastrada" body="Cadastre uma feira para gerenciar seu elenco." /><Button onPress={add}>Cadastrar feira</Button></>}
  </>;
}

type ManageMarket = (action: 'schedule' | 'date' | 'opening', market: Market, date?: MarketDate, specificDateOnly?: boolean) => void;

export function EntityDetail({ kind, id, signedIn, revision, login, open, edit, manage, showParticipations, showListing, rosterOnly, initialDate }: {

  kind: Kind; id: string; signedIn: boolean; revision: number; login?: () => void;

  open: OpenEntity; edit: (item: Profile) => void; manage: ManageMarket;

  showParticipations: (id: string, section: 'openings' | 'entries') => void;

  showRoster: (id: string, dateId?: string) => void; rosterOnly: boolean; initialDate?: string;

  showListing: (marketId: string, openingId: string, day: string) => void;

}) {

  const load = useCallback(() => kind === 'market' ? api.market(id) : api.vendor(id), [id, kind]);

  const result = useResource<Market | Vendor | null>(load, revision);

  const [chosen, setChosen] = useState(initialDate);

  const [showAllDates, setShowAllDates] = useState(false);
  const [showAllAppearances, setShowAllAppearances] = useState(false);

  const [removing, setRemoving] = useState<{ date: string; vendor: string }>();

  const [removeBusy, setRemoveBusy] = useState(false);

  const [removeError, setRemoveError] = useState('');
  const [replacementDate, setReplacementDate] = useState<MarketDate>();

  const [canceledAppearance, setCanceledAppearance] = useState('');

  async function removeVendor(all: boolean) {

    if (!removing || removeBusy) return;

    setRemoveBusy(true);

    setRemoveError('');

    try {

      await api.removeMarketVendor(removing.date, removing.vendor, all);
      if (!all && kind === 'market') {
        setReplacementDate((result.value as Market | null)?.dates?.find(item => item.id === removing.date));
      }

      setRemoving(undefined);

      result.reload();

    } catch (failure) { setRemoveError(errorMessage(failure)); }

    finally { setRemoveBusy(false); }

  }

  const profile = result.value;

  if (!profile) return <><NetworkState {...result} retry={result.reload} />

    {!result.loading && !result.error && <Empty title="Perfil indisponível" body="Este cadastro não está disponível." />}</>;

  const market = kind === 'market' ? profile as Market : undefined;

  const dates = market?.dates ?? [];

  const date = dates.find(item => item.id === chosen) ?? dates[0];

  const firstDates = dates.slice(0, 4);

  const visibleDates = showAllDates ? dates : date && !firstDates.includes(date) ? [...firstDates.slice(0, 3), date] : firstDates;

  const vendor = kind === 'vendor' ? profile as Vendor : undefined;

  if (rosterOnly && !market?.owned) return <Empty title="Elenco indisponível" body="O elenco é gerenciado pelo organizador da feira." />;

  function lineupVendor(item: Profile) {

    return <>

      <EntityCard item={item} showRating onPress={() => open('vendor', item.id)} />

      {market?.owned && date && !date.canceled && (removing?.vendor === item.id && removing.date === date.id ? <>

        <Text style={ui.body}>De quais datas você quer remover {item.name}?</Text>

        <ErrorText>{removeError}</ErrorText>

        <Button variant="danger" disabled={removeBusy} onPress={() => void removeVendor(false)}>Remover desta data</Button>

        <Button variant="danger" disabled={removeBusy} onPress={() => void removeVendor(true)}>Remover de todas as próximas datas</Button>

        <Button variant="secondary" disabled={removeBusy} onPress={() => setRemoving(undefined)}>Voltar</Button>

      </> : <Button variant="danger" disabled={removeBusy} onPress={() => {

        setRemoveError('');

        setRemoving({ date: date.id, vendor: item.id });

      }}>Remover expositor</Button>)}

    </>;

  }

  return <>

    {!rosterOnly && <Panel>

      <ProfileSummary item={profile} showInstagram={false} photoClickable />

      {market && <Text style={ui.body}>{market.address}</Text>}

      {profile.description ? <Text style={ui.body}>{profile.description}</Text> : null}


      {vendor?.instagram && signedIn && <Button variant="secondary" social="instagram"

        onPress={() => openUrl(instagramUrl(vendor.instagram!))}>@{vendor.instagram}</Button>}

      {vendor && !!vendor.photos?.length && <Text style={ui.label}>Fotos dos produtos</Text>}

      <PhotoStrip photos={profile.photos} />

      {market && <Button variant="secondary" icon="directions" onPress={() => openUrl(mapsUrl({

        cityId: market.city.id, address: market.address, point: marketPoint(market),

      }, [market.city]))}>Como chegar</Button>}

      {profile.owned && <Button variant="secondary" icon="pencil-outline" onPress={() => edit(profile)}>

        {kind === 'market' ? 'Editar feira' : 'Editar expositor'}

      </Button>}

    </Panel>}

    {replacementDate && market && <Sheet title="Criar anúncio de substituição?" onClose={() => setReplacementDate(undefined)}>
      <Text style={ui.body}>Expositor removido somente de {dateAndTime(replacementDate.day, replacementDate.starts, replacementDate.ends)}. Deseja criar um anúncio para encontrar um substituto nesta data?</Text>
      <Button onPress={() => {
        const selectedDate = replacementDate;
        setReplacementDate(undefined);
        manage('opening', market, selectedDate, true);
      }}>Criar anúncio para esta data</Button>
      <Button variant="secondary" onPress={() => setReplacementDate(undefined)}>Agora não</Button>
    </Sheet>}

    {market && <>

      <Text accessibilityRole="header" style={rosterOnly ? ui.heading : ui.sectionTitle}>{rosterOnly ? 'Elenco' : 'Datas e expositores'}</Text>

      {rosterOnly && <Text style={ui.body}>{market.name}</Text>}

      {market.owned && !rosterOnly && <View style={circuit.row}>

        <Button variant="secondary" icon="calendar-sync" onPress={() => manage('schedule', market)}>Configurar agenda semanal</Button>

        <Button variant="secondary" icon="calendar-plus" onPress={() => manage('date', market)}>Adicionar data</Button>

      </View>}

      <View style={circuit.row}>{visibleDates.map(item => <Chip key={item.id} selected={item.id === date?.id}

        label={dateAndTime(item.day, item.starts, item.ends) + (item.canceled ? ' · Cancelada' : '')} onPress={() => setChosen(item.id)} />)}</View>

      {dates.length > 4 && <Button variant="secondary" onPress={() => setShowAllDates(value => !value)}>

        {showAllDates ? 'Ver menos datas' : 'Ver mais datas'}

      </Button>}

      {date ? <Panel>

        <Text style={ui.label}>{dateAndTime(date.day, date.starts, date.ends)}</Text>

        {date.canceled && <StatusTag warning>Data cancelada</StatusTag>}

        {rosterOnly ? <DateRoster date={date} renderVendor={lineupVendor}

          openListing={openingId => showListing(market.id, openingId, date.day)} /> : !date.canceled && (date.lineup.length ? date.lineup.map(item =>

          <View key={item.id} style={{ gap: 8 }}>{lineupVendor(item)}</View>) :

          <Text style={ui.body}>Nenhum expositor confirmado para esta data.</Text>)}

        {!rosterOnly && !date.canceled && market.owned && <>

          <Button variant="secondary" onPress={() => manage('date', market, date)}>Editar data</Button>

          <Button variant="secondary" onPress={() => manage('opening', market, date)}>Criar vaga para expositor</Button>

        </>}

      </Panel> : <Text style={ui.body}>Nenhuma data futura cadastrada.</Text>}

      {!rosterOnly && signedIn && market.can_view_openings && !market.owned && <View style={circuit.row}>
        <Button variant="secondary" onPress={() => showParticipations(market.id, 'openings')}>Ver anúncios da feira</Button>
      </View>}

    </>}

    {vendor && <>

      <SectionHeading>Próximas participações</SectionHeading>

      {!!canceledAppearance && <Text accessibilityLiveRegion="polite" style={ui.body}>{canceledAppearance}</Text>}

      {vendor.appearances?.length ? vendor.appearances.slice(0, showAllAppearances ? undefined : 3).map(item => <VendorDate key={item.occurrence_id}

        item={item} vendorId={vendor.owned ? vendor.id : undefined} open={() => open('market', item.market_id)}

        canceled={() => { setCanceledAppearance('Participação cancelada em ' + dateAndTime(item.day, item.starts, item.ends) + '.'); result.reload(); }} />) :

        <Text style={ui.body}>Nenhuma participação futura confirmada.</Text>}
      {(vendor.appearances?.length ?? 0) > 3 && <Button variant="secondary" onPress={() => setShowAllAppearances(value => !value)}>{showAllAppearances ? 'Ver menos' : 'Ver mais'}</Button>}

    </>}

    {!profile.owned && <Feedback profile={profile} kind={kind} signedIn={signedIn} login={login} reload={result.reload} />}

  </>;

}

const rosterFilters: { status: DateRosterListing['status']; label: string; empty: string }[] = [

  { status: 'open', label: 'Abertas', empty: 'Nenhuma vaga aberta para esta data.' },

  { status: 'confirmed', label: 'Confirmadas', empty: 'Nenhuma participação confirmada para esta data.' },

  { status: 'canceled', label: 'Canceladas', empty: 'Nenhuma vaga ou participação cancelada para esta data.' },

  { status: 'applied', label: 'Aprovações pendentes', empty: 'Nenhuma inscrição aguardando aprovação para esta data.' },

];

function DateRoster({ date, renderVendor, openListing }: {

  date: MarketDate; renderVendor: (vendor: Profile) => React.ReactNode; openListing: (id: string) => void;

}) {

  const [status, setStatus] = useState<DateRosterListing['status']>('confirmed');

  const load = useCallback(() => api.dateRoster(date.id), [date.id]);

  const result = useResource(load);

  const rows = result.value?.filter(item => item.status === status);

  return <>

    <View style={circuit.row}>{rosterFilters.map(filter => <Chip key={filter.status} label={filter.label}

      selected={filter.status === status} onPress={() => setStatus(filter.status)} />)}</View>

    <NetworkState {...result} retry={result.reload} />

    {rows?.length === 0 && <Text style={ui.body}>{rosterFilters.find(item => item.status === status)?.empty}</Text>}

    {rows?.map(item => <Panel key={item.id}>

      <StatusTag warning={item.status === 'canceled'}>{item.label}</StatusTag>

      {item.status !== 'applied' && <PendingApprovalTag count={item.pending_approvals} />}

      {!!item.title && <Text style={ui.sectionTitle}>{item.title}</Text>}

      <CategoryTags values={[item.category]} />

      <Text style={ui.small}>{feeLabel(item.fee_cents, item.fee_frequency)}</Text>

      {item.note ? <Text style={ui.body}>{item.note}</Text> : null}

      {item.vendor && (item.status === 'confirmed' ? renderVendor(item.vendor) : <Text style={ui.body}>{item.vendor.name}</Text>)}

      <Button variant="secondary" onPress={() => openListing(item.opening_id)}>Ver vaga</Button>

    </Panel>)}

  </>;

}

function VendorDate({ item, vendorId, open, canceled }: {

  item: VendorAppearance; vendorId?: string; open: () => void; canceled: () => void;

}) {

  const [confirm, setConfirm] = useState(false);

  const [busy, setBusy] = useState(false);

  const [error, setError] = useState('');

  async function cancelDate() {

    if (!vendorId || busy) return;

    setBusy(true);

    setError('');

    try { await api.cancelVendorDate(item.occurrence_id, vendorId); canceled(); }

    catch (failure) { setError(errorMessage(failure)); }

    finally { setBusy(false); }

  }

  const date = dateAndTime(item.day, item.starts, item.ends);

  if (!vendorId) return <Button variant="secondary" onPress={open}>{item.market} · {date}</Button>;

  return <Panel>

    <Button variant="secondary" onPress={open}>{item.market} · {date}</Button>

    {confirm ? <>

      <Text style={ui.body}>Seu negócio sairá da lista de expositores desta data.</Text>

      <ErrorText>{error}</ErrorText>

      <Button variant="danger" busy={busy} onPress={() => void cancelDate()}>Confirmar cancelamento</Button>

      <Button variant="secondary" disabled={busy} onPress={() => setConfirm(false)}>Voltar</Button>

    </> : <Button variant="danger" onPress={() => setConfirm(true)}>Cancelar minha participação</Button>}

  </Panel>;

}

function Feedback({ kind, profile, signedIn, login, reload }: {

  kind: Kind; profile: Profile; signedIn: boolean; login?: () => void; reload: () => void;

}) {

  const [stars, setStars] = useState(0);

  const [reporting, setReporting] = useState(false);

  const [reason, setReason] = useState('');

  const [busy, setBusy] = useState(false);

  const [message, setMessage] = useState('');

  async function submit(report: boolean) {

    setMessage('');

    setBusy(true);

    try {

      if (report) { await api.report(kind, profile.id, reason.trim()); setReporting(false); setMessage('Denúncia enviada.'); }

      else { await api.rate(kind, profile.id, stars); reload(); }

    } catch (failure) { setMessage(errorMessage(failure)); }

    finally { setBusy(false); }

  }

  if (!signedIn) return login ? <Button variant="secondary" onPress={login}>Entrar para avaliar</Button> : null;

  return <Panel>

    {profile.rating.mine ? <Text style={ui.body}>Sua avaliação · {profile.rating.mine} de 5</Text> : <>

      <Text accessibilityRole="header" style={ui.sectionTitle}>Avaliar {kind === 'market' ? 'feira' : 'expositor'}</Text>

      <View style={circuit.row}>{[1, 2, 3, 4, 5].map(value => <Chip key={value} label={value + (value === 1 ? ' estrela' : ' estrelas')}

        icon={value <= stars ? 'star' : 'star-outline'} selected={value === stars} onPress={() => setStars(value)} />)}</View>

      <Button busy={busy} disabled={!stars} onPress={() => void submit(false)}>Enviar avaliação</Button>

    </>}

    <Button variant="secondary" icon="flag-outline" onPress={() => setReporting(value => !value)}>Denunciar perfil</Button>

    {reporting && <>

      <Field icon="flag-outline" label="Motivo da denúncia" value={reason} onChangeText={setReason} maxLength={600} multiline />

      <Button busy={busy} disabled={reason.trim().length < 5} onPress={() => void submit(true)}>Enviar denúncia</Button>

    </>}

    <Text accessibilityLiveRegion="polite" style={ui.small}>{message}</Text>

  </Panel>;

}

export function ProfileEditor({ kind, initial, done, deleted, cancel }: {

  kind: Kind; initial?: Profile; done: (id: string) => void; deleted: () => void; cancel: () => void;

}) {

  const base = initial as Market | undefined;

  const [name, setName] = useState(initial?.name ?? '');

  const [ownerName, setOwnerName] = useState(initial?.owner_name ?? '');

  const [description, setDescription] = useState(initial?.description ?? '');

  const category: Category = initial?.category ?? 'food';

  const [vendorCategories, setVendorCategories] = useState<Category[]>(initial?.categories ?? [initial?.category ?? 'food']);

  const defaultCity = useDefaultCity();
  const [city, setCity] = useState<City | undefined>(initial?.city ?? defaultCity);

  const [address, setAddress] = useState(base?.address ?? '');

  const [point, setPoint] = useState<Point | null>(base && kind === 'market' ? marketPoint(base) : null);

  const [showMap, setShowMap] = useState(false);

  const [phone, setPhone] = useState(initial?.phone ?? '');

  useEffect(() => {

    if (initial) return;

    let active = true;

    api.accountProfile().then(profile => {

      if (active) { setOwnerName(value => value || profile.name || ''); setPhone(value => value || profile.phone || ''); }

    }).catch(() => {});

    return () => { active = false; };

  }, [initial]);

  const [photos, setPhotos] = useState(initial?.photos ?? []);

  const [photoBusy, setPhotoBusy] = useState(false);

  const [avatar, setAvatar] = useState(initial?.cover ?? null);

  const [avatarBusy, setAvatarBusy] = useState(false);

  const [instagram, setInstagram] = useState(initial?.instagram ?? '');

  const [busy, setBusy] = useState(false);

  const [error, setError] = useState('');

  const [confirmDelete, setConfirmDelete] = useState(false);

  const [deleteError, setDeleteError] = useState('');

  async function pickAvatar() {

    setAvatarBusy(true);

    setError('');

    try {

      const image = await chooseAvatar();

      if (image) setAvatar(image);

    } catch { setError('Não foi possível preparar a foto de perfil. Escolha outra imagem.'); }

    finally { setAvatarBusy(false); }

  }

  async function deleteStore() {

    if (!initial || busy) return;

    setBusy(true);

    setDeleteError('');

    try { await (kind === 'vendor' ? api.deleteVendor(initial.id) : api.deleteMarket(initial.id)); deleted(); }

    catch (failure) { setDeleteError(errorMessage(failure)); }

    finally { setBusy(false); }

  }

  async function save() {

    if (photoBusy || avatarBusy || busy) return;

    const normalized = normalizePhone(phone);

    if (name.trim().length < 2) return setError('Informe o nome de exposição ou da feira.');

    if (!city) return setError('Selecione o estado e a cidade em Escolher cidade.');

    if (!normalized) return setError(errorMessage({ message: 'invalid_phone' }));

    if (kind === 'market' && address.trim().length < 2) return setError('Informe o endereço da feira.');

    if (kind === 'vendor' && ownerName.trim().length < 2) return setError(errorMessage({ message: 'invalid_owner_name' }));

    if (kind === 'vendor' && !vendorCategories.length) return setError('Selecione pelo menos uma categoria.');

    const handle = kind === 'vendor' ? normalizeInstagram(instagram) : null;

    if (kind === 'vendor' && instagram.trim() && !handle) return setError(errorMessage({ message: 'invalid_instagram' }));

    setBusy(true); setError('');

    const values: ProfileDraft = { name, description, category, city_id: city.id, phone: normalized, photos,

      published: true, address, lat: point?.lat, lng: point?.lng,

      avatar, categories: vendorCategories, ...(kind === 'vendor' ? { instagram: handle, owner_name: ownerName.trim() } : {}) };

    try { done(await api.saveProfile(kind, initial?.id ?? null, values)); }

    catch (failure) { setError(errorMessage(failure)); }

    finally { setBusy(false); }

  }

  return <>

    <Text accessibilityRole="header" style={ui.heading}>{initial ? 'Editar ' : 'Cadastrar '}{kind === 'market' ? 'feira' : 'expositor'}</Text>

    {kind === 'vendor' ? <>

      <Panel>

        <View style={profileStyles.identity}>

          <Pressable accessibilityRole="button" accessibilityLabel={avatar ? 'Trocar foto de perfil' : 'Adicionar foto de perfil'}

            accessibilityState={{ disabled: busy || photoBusy || avatarBusy, busy: avatarBusy }}

            disabled={busy || photoBusy || avatarBusy} onPress={() => void pickAvatar()} style={profileStyles.photo}>

            <Avatar name={name} photo={avatar} size={64} />

            <View style={profileStyles.camera}>

              {avatarBusy ? <ActivityIndicator size="small" color={color.white} /> : <Icon name="camera-plus-outline" size={15} tint={color.white} />}

            </View>

          </Pressable>

          <View style={profileStyles.displayName}>

            <Field label="Nome de exposição" value={name} onChangeText={setName} maxLength={80} />

          </View>

        </View>

        {avatar && <Button variant="danger" disabled={busy || avatarBusy} onPress={() => setAvatar(null)}>

          Remover foto de perfil

        </Button>}

        <Field label="Instagram (opcional)" social="instagram" value={instagram} onChangeText={setInstagram}

          autoCapitalize="none" autoCorrect={false} />

      </Panel>

      <Field icon="account-outline" label="Nome do responsável" value={ownerName} onChangeText={setOwnerName} maxLength={100} />

    </> : <Field icon="storefront-outline" label="Nome da feira" value={name} onChangeText={setName} maxLength={80} />}

    {kind === 'market' && <Panel>

      <Avatar name={name} photo={avatar} size={64} />

      <Button variant="secondary" busy={avatarBusy} onPress={() => void pickAvatar()}>Adicionar foto de perfil da feira</Button>

    </Panel>}

    <PhoneField business value={phone} onChange={setPhone} />

    <SectionHeading>Localização</SectionHeading>
    <CityField city={city} onChange={value => { setCity(value); setPoint(null); }} />

    <SectionHeading>Sobre o perfil</SectionHeading>
    <Field icon="text-box-outline" label="Descrição" value={description} onChangeText={setDescription} multiline maxLength={1500} />

    {<View style={ui.field}>

      <SectionHeading>Categorias</SectionHeading>

      <View style={circuit.row}>{categoryKeys.map(key => <Chip key={key} icon={categoryIcons[key]} label={categories[key]} selected={vendorCategories.includes(key)}

        onPress={() => setVendorCategories(current => current.includes(key) ? current.filter(value => value !== key) : [...current, key])} />)}</View>

    </View>}

    {kind === 'market' && <>

      <Field icon="map-marker-outline" label="Endereço da feira" value={address} onChangeText={setAddress} maxLength={160} />

      {city && <Button variant="secondary" onPress={() => setShowMap(value => !value)}>{showMap ? 'Ocultar mapa' : 'Marcar localização no mapa'}</Button>}

      {city && showMap && <MapPicker key={city.id} city={city} point={point} onChange={setPoint} />}

    </>}

    <PhotoField profile photos={photos} onChange={setPhotos} onWorking={setPhotoBusy} disabled={busy || avatarBusy}

      title={kind === 'vendor' ? 'Fotos dos produtos' : undefined}

      hint={kind === 'vendor' ? 'Adicione até dez fotos dos produtos do seu negócio.' : undefined} />

    <FormActions label="Publicar" busy={busy || photoBusy || avatarBusy}

      error={error} onSave={() => void save()} onCancel={cancel} />

    {initial && <>

      <Button variant="danger" disabled={busy || photoBusy || avatarBusy} onPress={() => {

        setDeleteError(''); setConfirmDelete(true);

      }}>Excluir este negócio</Button>

      {confirmDelete && <Sheet title="Excluir este negócio?" onClose={() => { if (!busy) setConfirmDelete(false); }}>

        <Text style={ui.body}>{initial.name} será excluído com suas fotos, avaliações e participações. Esta ação é permanente.</Text>

        <ErrorText>{deleteError}</ErrorText>

        <Button variant="danger" busy={busy} onPress={() => void deleteStore()}>Confirmar exclusão do negócio</Button>

      </Sheet>}

    </>}

  </>;

}

const profileStyles = StyleSheet.create({

  identity: { flexDirection: 'row', alignItems: 'center', gap: 14 },

  photo: { position: 'relative', borderRadius: 32 },

  camera: { position: 'absolute', right: -3, bottom: -3, width: 27, height: 27, borderRadius: 14,

    backgroundColor: color.green, borderColor: color.white, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },

  displayName: { flex: 1, minWidth: 0 },

});

export function ScheduleEditor({ market, date, repeating, done, cancel }: {

  market: Market; date?: MarketDate; repeating: boolean; done: () => void; cancel: () => void;

}) {

  const schedule = repeating ? market.schedule : null;

  const [from, setFrom] = useState(date?.day ?? schedule?.first_day ?? '');

  const [until, setUntil] = useState(schedule?.last_day ?? '');

  const [start, setStart] = useState(time(date?.starts ?? schedule?.starts) || '09:00');

  const [end, setEnd] = useState(time(date?.ends ?? schedule?.ends) || '17:00');

  const [days, setDays] = useState(schedule?.weekdays ?? [6]);

  const [confirmCancel, setConfirmCancel] = useState(false);

  const [busy, setBusy] = useState(false);

  const [error, setError] = useState('');

  async function save(cancelDate = false) {

    if (!cancelDate && (!from || !validTime(start) || !validTime(end) || start >= end || (repeating && (!until || !days.length)))) {

      return setError('Confira as datas, os dias e os horários.');

    }

    setBusy(true); setError('');

    try {

      if (repeating) await api.schedule(market.id, { weekdays: days, first_day: from, last_day: until, starts: start, ends: end });

      else await api.saveDate(market.id, date?.id ?? null, { day: from, starts: start, ends: end }, cancelDate);

      done();

    } catch (failure) { setError(errorMessage(failure)); }

    finally { setBusy(false); }

  }

  return <>

    <Text accessibilityRole="header" style={ui.heading}>{repeating ? 'Agenda semanal' : date ? 'Editar data da feira' : 'Nova data da feira'}</Text>

    <SectionHeading>Datas</SectionHeading>
    <DateField label={repeating ? 'Primeira data' : 'Data da feira'} min={today()} value={from} onChange={setFrom} />

    {repeating && <>

      <DateField label="Última data" min={from && from > today() ? from : today()} value={until} onChange={setUntil} />

      <SectionHeading>Dias da semana</SectionHeading>

      <View style={circuit.row}>{['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((name, index) =>

        <Chip key={name} label={name} selected={days.includes(index)}

          onPress={() => setDays(value => value.includes(index) ? value.filter(day => day !== index) : [...value, index])} />)}</View>

      <Text style={ui.small}>Datas com vagas e alterações individuais são mantidas. Edite essas datas no perfil da feira.</Text>

    </>}

    <SectionHeading>Horários</SectionHeading>
    <Field icon="clock-outline" label="Início (HH:MM)" value={start} onChangeText={setStart} maxLength={5} />

    <Field icon="clock-outline" label="Fim (HH:MM)" value={end} onChangeText={setEnd} maxLength={5} />

    {date && (confirmCancel ? <>

      <Text style={ui.body}>Cancelar esta data também cancela as participações vinculadas a ela.</Text>

      <Button variant="danger" busy={busy} onPress={() => void save(true)}>Confirmar cancelamento</Button>

    </> : <Button variant="danger" onPress={() => setConfirmCancel(true)}>Cancelar data da feira</Button>)}

    <FormActions busy={busy} error={error} onSave={() => void save()} onCancel={cancel} />

  </>;

}

export function Dashboard({ vendor, revision, open, listing, add, calendarOnly = false, calendar, nearby }: {

  calendarOnly?: boolean; calendar: () => void; nearby: ReactNode; add: () => void; vendor: boolean; revision: number; open: OpenEntity; listing: (market: string, id: string, day: string) => void;

}) {

  const [expanded, setExpanded] = useState(false);
  const [eventStatus,setEventStatus] = useState<'open'|'canceled'|undefined>('open');

  const load = useCallback(async () => {

    const mine = await api.mine();

    let events = vendor

      ? (await Promise.all(mine.vendors.map(item => api.vendor(item.id)))).flatMap(item =>

          (item?.appearances ?? []).map(date => ({ ...date, profile: item!, opening: '' })))

      : (await Promise.all(mine.markets.map(item => api.market(item.id)))).flatMap(item =>

          (item?.dates ?? []).filter(date => !date.canceled).map(date => ({

            occurrence_id: date.id, market_id: item!.id, market: item!.name, day: date.day,

            starts: date.starts, ends: date.ends, profile: item!, opening: '',

          })));

    const participations = vendor ? (await api.dashboard(0,undefined,calendarOnly ? eventStatus : 'open')).entries : [];
    if(vendor && calendarOnly) events = participations.map(entry => ({
      occurrence_id: entry.id,market_id:entry.market_id,market:entry.market,day:entry.day,
      starts:entry.starts,ends:entry.ends,profile:entry.vendor_profile,opening:entry.series_id,
    }));

    return { profiles: vendor ? mine.vendors : mine.markets, events: events.map(event => ({

      ...event, opening: participations.find(entry => entry.market_id === event.market_id &&

        entry.day === event.day && entry.vendor_id === event.profile.id && entry.status === 'confirmed')?.series_id ?? event.opening,

    })).sort((a,b) => a.day.localeCompare(b.day)) };

  }, [vendor,calendarOnly,eventStatus]);

  const result = useResource(load, revision);

  return <>

    <Text style={ui.heading}>{calendarOnly ? 'Meu calendário' : 'Meu painel'}</Text>

    <NetworkState {...result} retry={result.reload} />

    {!calendarOnly && result.value?.profiles.length === 0 && <Panel>
      <Text style={ui.body}>{vendor ? 'Cadastre seu primeiro negócio para participar das feiras.' : 'Cadastre sua primeira feira para começar.'}</Text>
      <Button icon="plus" onPress={add}>{vendor ? 'Cadastrar expositor' : 'Cadastrar feira'}</Button>
    </Panel>}
    {!calendarOnly && result.value?.profiles.map(item => <EntityCard key={item.id} item={item} onPress={() => open(vendor ? 'vendor' : 'market',item.id)} />)}
    {!calendarOnly && !!result.value?.profiles.length && <Button icon="plus" variant="secondary" onPress={add}>
      {vendor ? 'Cadastrar outro expositor' : 'Cadastrar outra feira'}
    </Button>}


    {calendarOnly && <View style={circuit.row}>
      <Chip label="Ativos" selected={eventStatus==='open'} onPress={()=>setEventStatus('open')} />
      <Chip label="Cancelados" selected={eventStatus==='canceled'} onPress={()=>setEventStatus('canceled')} />
      <Chip label="Todos" selected={!eventStatus} onPress={()=>setEventStatus(undefined)} />
    </View>}
    <SectionHeading>{calendarOnly ? 'Eventos' : 'Próximos eventos'}</SectionHeading>

    {((calendarOnly || (!vendor && expanded)) ? result.value?.events : result.value?.events.slice(0,3))?.map(event =>

      <Button key={event.occurrence_id+event.profile.id} variant="secondary" onPress={() =>

        vendor && event.opening ? listing(event.market_id,event.opening,event.day) : open('market',event.market_id)}>

        {event.market + ' · ' + dateAndTime(event.day,event.starts,event.ends)}

      </Button>)}

    {result.value?.events.length === 0 && <Text style={ui.body}>Nenhum evento confirmado.</Text>}

    {!calendarOnly && (result.value?.events.length ?? 0)>3 && <Button variant="secondary" onPress={vendor ? calendar : () => setExpanded(value=>!value)}>

      {vendor ? 'Ver meu calendário' : expanded ? 'Ver menos' : 'Ver todos'}

    </Button>}

    {vendor && !calendarOnly && nearby}
  </>;

}

