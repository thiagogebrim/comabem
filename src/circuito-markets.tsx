import { readDevicePoint } from './circuito-location';
import { findAddress, reverseAddress } from './circuito-geocoding';
import { useDefaultCity } from './circuito-preferences';
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';

import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { api, categories, errorMessage, type Category, type DateRosterListing, type Kind, type Market, type MarketDate, type Profile,

  type ProfileDraft, type Vendor, type VendorAppearance, type VisitFilters } from './circuito-api';

import { categoryIcons, categoryKeys, CategoryField, CategoryTags, CityField, dateAndTime, EntityCard, feeLabel, FormActions, NetworkState, openUrl, Panel, PhoneField, PhotoStrip,

  ProfileSummary, RatingSummary, styles as circuit, time, today, useResource, validTime } from './circuito-ui';

import { DateField } from './calendar';

import { MapPicker } from './map';

import { instagramUrl, normalizeInstagram, normalizePhone, type City, type Point, validPoint, mapsUrl } from './model';

import { chooseAvatar, PhotoField } from './photos';

import { PendingApprovalTag, StatusTag } from './circuito-participation';

import { Avatar, Button, Chip, color, Empty, ErrorText, Field, Icon, IconButton, PickerField, SectionHeading, Sheet, styles as ui, type IconName } from './ui';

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

  const locationControls = <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0 }}><CityField city={filters.city} optional onChange={chooseCity} /></View>
        {locating ? <ActivityIndicator accessibilityLabel="Obtendo localização" color={color.green} /> :
          <IconButton name="crosshairs-gps" label="Usar minha localização" onPress={() => void locate()} />}
      </View>;

  return <>

    {compact ? <View style={brandStyles.compactHeader}>
      <Text accessibilityRole="header" style={ui.sectionTitle}>Feiras próximas</Text>
      {locationControls}
      <ErrorText>{locationError}</ErrorText>
    </View> : <Panel>

      <View style={brandStyles.hero}>
        <View style={brandStyles.eyebrow}><Icon name="map-marker-radius-outline" size={16} tint={color.green} /><Text style={brandStyles.eyebrowText}>DESCUBRA PERTO DE VOCÊ</Text></View>
        <Text accessibilityRole="header" style={ui.heading}>Feiras próximas</Text>
        <Text style={ui.body}>Encontre feiras, sabores e experiências na sua região.</Text>
      </View>

      {locationControls}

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
  hero: { gap: 6, paddingVertical: 6 },
  eyebrow: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: color.light,
    borderRadius: 14, paddingHorizontal: 9, paddingVertical: 5 },
  eyebrowText: { color: color.green, fontSize: 11, fontWeight: '800', letterSpacing: 0.7 },
  compactHeader: { gap: 10, padding: 16, borderRadius: 20, backgroundColor: color.white, borderWidth: 1, borderColor: color.border },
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

export function EntityDetail({ kind, id, signedIn, revision, login, open, edit, manage, showParticipations, showListing, rosterOnly, initialDate, vendorMode = false }: {

  kind: Kind; id: string; signedIn: boolean; revision: number; login?: () => void; vendorMode?: boolean;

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

  if (market && !rosterOnly) {
    const overview = <Panel>
      <ProfileSummary item={profile} showInstagram={false} photoClickable />
      <View style={marketProfileStyles.quickActions}>
        <Button variant="secondary" icon="directions" onPress={() => openUrl(mapsUrl({
          cityId: market.city.id, address: market.address, point: marketPoint(market),
        }, [market.city]))}>Como chegar</Button>
        {profile.owned && <Button variant="secondary" icon="pencil-outline" onPress={() => edit(profile)}>Editar feira</Button>}
        {signedIn && vendorMode && market.can_view_openings && <Button variant="secondary" icon="bullhorn-outline"
          onPress={() => showParticipations(market.id, 'openings')}>Ver anúncios para expositores</Button>}
      </View>
    </Panel>;

    const about = <Panel>
      <View style={marketProfileStyles.dataRow}>
        <View style={marketProfileStyles.dataIcon}><Icon name="map-marker-outline" size={20} tint={color.green} /></View>
        <View style={marketProfileStyles.dataContent}>
          <Text style={marketProfileStyles.dataLabel}>Endereço</Text>
          <Text style={ui.body}>{market.address}</Text>
        </View>
      </View>
      <View style={marketProfileStyles.dataRow}>
        <View style={marketProfileStyles.dataIcon}><Icon name="text-box-outline" size={20} tint={color.green} /></View>
        <View style={marketProfileStyles.dataContent}>
          <Text style={marketProfileStyles.dataLabel}>Sobre a feira</Text>
          <Text style={ui.body}>{profile.description || 'Esta feira ainda não adicionou uma descrição.'}</Text>
        </View>
      </View>
    </Panel>;

    const gallery = profile.photos?.length ? <Panel><PhotoStrip photos={profile.photos} /></Panel> :
      <Empty icon="image-multiple-outline" title="Nenhuma foto publicada" body="As fotos da feira aparecerão aqui." />;

    const agenda = <>
      {market.owned && <View style={circuit.row}>
        <Button variant="secondary" icon="calendar-sync" onPress={() => manage('schedule', market)}>Configurar agenda semanal</Button>
        <Button variant="secondary" icon="calendar-plus" onPress={() => manage('date', market)}>Adicionar data</Button>
      </View>}
      <View style={circuit.row}>{visibleDates.map(item => <Chip key={item.id} selected={item.id === date?.id}
        label={dateAndTime(item.day, item.starts, item.ends) + (item.canceled ? ' · Cancelada' : '')} onPress={() => setChosen(item.id)} />)}</View>
      {dates.length > 4 && <Button variant="secondary" onPress={() => setShowAllDates(value => !value)}>
        {showAllDates ? 'Ver menos datas' : 'Ver mais datas'}
      </Button>}
      {date ? <Panel>
        <View style={marketProfileStyles.dateHeading}>
          <View style={marketProfileStyles.dataIcon}><Icon name="calendar-blank-outline" size={20} tint={color.green} /></View>
          <Text style={ui.label}>{dateAndTime(date.day, date.starts, date.ends)}</Text>
        </View>
        {date.canceled && <StatusTag warning>Data cancelada</StatusTag>}
        {!date.canceled && (date.lineup.length ? date.lineup.map(item =>
          <View key={item.id} style={{ gap: 8 }}>{lineupVendor(item)}</View>) :
          <Text style={ui.body}>Nenhum expositor confirmado para esta data.</Text>)}
        {!date.canceled && market.owned && <>
          <Button variant="secondary" onPress={() => manage('date', market, date)}>Editar data</Button>
          <Button variant="secondary" onPress={() => manage('opening', market, date)}>Criar vaga para expositor</Button>
        </>}
      </Panel> : <Empty icon="calendar-blank-outline" title="Nenhuma data futura" body="As próximas datas da feira aparecerão aqui." />}
    </>;

    const reviews = profile.owned ? <Panel>
      <RatingSummary value={profile.rating} />
      <Text style={ui.body}>As avaliações recebidas pela feira são exibidas no perfil público.</Text>
    </Panel> : <Feedback profile={profile} kind="market" signedIn={signedIn} login={login} reload={result.reload} />;

    return <>
      <MarketProfileLayout overview={overview} about={about} gallery={gallery} agenda={agenda} reviews={reviews} />
      {replacementDate && <Sheet title="Criar anúncio de substituição?" onClose={() => setReplacementDate(undefined)}>
        <Text style={ui.body}>Expositor removido somente de {dateAndTime(replacementDate.day, replacementDate.starts, replacementDate.ends)}. Deseja criar um anúncio para encontrar um substituto nesta data?</Text>
        <Button onPress={() => {
          const selectedDate = replacementDate;
          setReplacementDate(undefined);
          manage('opening', market, selectedDate, true);
        }}>Criar anúncio para esta data</Button>
        <Button variant="secondary" onPress={() => setReplacementDate(undefined)}>Agora não</Button>
      </Sheet>}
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

      {market && signedIn && vendorMode && market.can_view_openings && <Button variant="secondary" icon="bullhorn-outline"
        onPress={() => showParticipations(market.id, 'openings')}>Ver anúncios para expositores</Button>}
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

type MarketProfileSection = 'profile' | 'about' | 'gallery' | 'agenda' | 'reviews';

const marketProfileMenu: { id: MarketProfileSection; label: string; title: string; icon: IconName }[] = [
  { id: 'profile', label: 'Perfil', title: 'Perfil da feira', icon: 'storefront-outline' },
  { id: 'about', label: 'Sobre', title: 'Informações', icon: 'information-outline' },
  { id: 'gallery', label: 'Fotos', title: 'Galeria', icon: 'image-multiple-outline' },
  { id: 'agenda', label: 'Agenda', title: 'Datas e expositores', icon: 'calendar-month-outline' },
  { id: 'reviews', label: 'Avaliar', title: 'Avaliações', icon: 'star-outline' },
];

function MarketProfileLayout({ overview, about, gallery, agenda, reviews }: {
  overview: ReactNode; about: ReactNode; gallery: ReactNode; agenda: ReactNode; reviews: ReactNode;
}) {
  const { height } = useWindowDimensions();
  const content = useRef<ComponentRef<typeof ScrollView>>(null);
  const offsets = useRef<Partial<Record<MarketProfileSection, number>>>({});
  const [active, setActive] = useState<MarketProfileSection>('profile');
  const sections: Record<MarketProfileSection, ReactNode> = { profile: overview, about, gallery, agenda, reviews };
  const viewportHeight = Math.max(520, Math.min(height - 115, 820));

  function goTo(id: MarketProfileSection) {
    setActive(id);
    content.current?.scrollTo({ y: Math.max(0, (offsets.current[id] ?? 0) - 8), animated: true });
  }

  return <View style={[marketProfileStyles.layout, { height: viewportHeight }]}>
    <View style={marketProfileStyles.rail}>
      {marketProfileMenu.map(item => {
        const selected = active === item.id;
        return <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={'Ir para ' + item.title}
          accessibilityState={{ selected }} onPress={() => goTo(item.id)}
          style={({ pressed }) => [marketProfileStyles.railItem, selected && marketProfileStyles.railItemActive, pressed && ui.pressed]}>
          <View style={[marketProfileStyles.railIcon, selected && marketProfileStyles.railIconActive]}>
            <Icon name={item.icon} size={20} tint={selected ? color.white : color.green} />
          </View>
          <Text numberOfLines={1} style={[marketProfileStyles.railLabel, selected && marketProfileStyles.railLabelActive]}>{item.label}</Text>
        </Pressable>;
      })}
    </View>
    <ScrollView ref={content} style={marketProfileStyles.content} nestedScrollEnabled showsVerticalScrollIndicator={false}
      contentContainerStyle={marketProfileStyles.sections} scrollEventThrottle={80}
      onScroll={event => {
        const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
        const atBottom = contentOffset.y + layoutMeasurement.height >= contentSize.height - 24;
        const current = contentOffset.y + 90;
        const visible = atBottom ? 'reviews' : [...marketProfileMenu].reverse()
          .find(item => (offsets.current[item.id] ?? Number.POSITIVE_INFINITY) <= current)?.id ?? 'profile';
        setActive(previous => previous === visible ? previous : visible);
      }}>
      {marketProfileMenu.map(item => <View key={item.id} onLayout={event => { offsets.current[item.id] = event.nativeEvent.layout.y; }}
        style={marketProfileStyles.section}>
        <View style={marketProfileStyles.sectionHeading}>
          <Icon name={item.icon} size={20} tint={color.green} />
          <Text accessibilityRole="header" style={ui.sectionTitle}>{item.title}</Text>
        </View>
        {sections[item.id]}
      </View>)}
    </ScrollView>
  </View>;
}

const marketProfileStyles = StyleSheet.create({
  layout: { flexDirection: 'row', gap: 12, minHeight: 520 },
  content: { flex: 1, minWidth: 0 },
  rail: { width: 82, paddingVertical: 8, paddingHorizontal: 5, gap: 6, borderRadius: 22,
    backgroundColor: color.white, borderWidth: 1, borderColor: color.border, alignSelf: 'stretch',
    shadowColor: color.ink, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.06, shadowRadius: 12, elevation: 2 },
  railItem: { minHeight: 64, alignItems: 'center', justifyContent: 'center', gap: 4, borderRadius: 16, paddingHorizontal: 3 },
  railItemActive: { backgroundColor: color.light },
  railIcon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: color.surface },
  railIconActive: { backgroundColor: color.green },
  railLabel: { color: color.muted, fontSize: 11, lineHeight: 14, fontWeight: '700', textAlign: 'center' },
  railLabelActive: { color: color.green, fontWeight: '800' },
  sections: { paddingRight: 2, paddingBottom: 80, gap: 22 },
  section: { gap: 12 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 2 },
  quickActions: { gap: 8 },
  dataRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 11 },
  dataIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: color.light, alignItems: 'center', justifyContent: 'center' },
  dataContent: { flex: 1, minWidth: 0, gap: 2 },
  dataLabel: { color: color.ink, fontSize: 14, lineHeight: 19, fontWeight: '800' },
  dateHeading: { flexDirection: 'row', alignItems: 'center', gap: 9 },
});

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

  const [showMap, setShowMap] = useState(kind === 'market');
  const [locationBusy, setLocationBusy] = useState(kind === 'market' && !initial);
  const [locationError, setLocationError] = useState('');
  const [lookupPoint, setLookupPoint] = useState<Point>();
  const [addressSearch, setAddressSearch] = useState('');
  const [mapVersion, setMapVersion] = useState(0);
  const locationRevision = useRef(0);

  const locateMarket = useCallback(async () => {
    const revision = ++locationRevision.current;
    setLocationBusy(true); setLocationError('');
    try {
      const found = await readDevicePoint();
      if (revision !== locationRevision.current) return;
      if (!validPoint(found)) throw new Error('Sua localização está fora do Brasil. Escolha a cidade e marque o endereço da feira no mapa.');
      setPoint(found); setLookupPoint(found); setShowMap(true); setMapVersion(value => value + 1);
    } catch (failure) {
      if (revision === locationRevision.current) setLocationError(failure instanceof Error ? failure.message : 'Informe o endereço ou marque o ponto no mapa.');
    } finally { if (revision === locationRevision.current) setLocationBusy(false); }
  }, []);

  useEffect(() => {
    if (kind !== 'market' || initial) return;
    let active = true;
    const revision = ++locationRevision.current;
    readDevicePoint().then(found => {
      if (!active || revision !== locationRevision.current) return;
      if (!validPoint(found)) throw new Error('Sua localização está fora do Brasil. Escolha a cidade e marque o endereço da feira no mapa.');
      setPoint(found); setLookupPoint(found); setShowMap(true); setMapVersion(value => value + 1);
    }).catch(failure => {
      if (active && revision === locationRevision.current) setLocationError(failure instanceof Error ? failure.message : 'Informe o endereço da feira.');
    }).finally(() => { if (active && revision === locationRevision.current) setLocationBusy(false); });
    return () => { active = false; };
  }, [kind, initial]);

  useEffect(() => {
    if (!lookupPoint) return;
    const revision = locationRevision.current;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      reverseAddress(lookupPoint, controller.signal).then(found => {
        if (revision !== locationRevision.current || controller.signal.aborted) return;
        if (found.address) setAddress(found.address);
        else setLocationError('Ponto selecionado. Complete o endereço da feira.');
        if (found.city) setCity(found.city);
        else setLocationError('Confira a cidade e o endereço do ponto selecionado.');
      }).catch(() => {
        if (!controller.signal.aborted && revision === locationRevision.current)
          setLocationError('Ponto selecionado. Não foi possível buscar o endereço; preencha-o manualmente.');
      });
    }, 700);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [lookupPoint]);

  useEffect(() => {
    if (kind !== 'market' || addressSearch.trim().length < 5) return;
    const revision = locationRevision.current;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLocationBusy(true); setLocationError('');
      findAddress(addressSearch, city, controller.signal).then(found => {
        if (revision !== locationRevision.current || controller.signal.aborted) return;
        setPoint(found.point); setShowMap(true); setMapVersion(value => value + 1);
        if (found.city) setCity(found.city);
      }).catch(() => {
        if (!controller.signal.aborted && revision === locationRevision.current)
          setLocationError('Endereço não encontrado. Continue digitando ou marque o ponto no mapa.');
      }).finally(() => {
        if (!controller.signal.aborted && revision === locationRevision.current) setLocationBusy(false);
      });
    }, 850);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [addressSearch, city, kind]);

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

  const [dateMode, setDateMode] = useState<'weekly' | 'custom'>('weekly');
  const [firstDay, setFirstDay] = useState(today());
  const [lastDay, setLastDay] = useState('');
  const [weekdays, setWeekdays] = useState([6]);
  const [customDays, setCustomDays] = useState([today()]);
  const [starts, setStarts] = useState('09:00');
  const [ends, setEnds] = useState('17:00');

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

    if (kind === 'market' && !initial) {
      if (!validTime(starts) || !validTime(ends) || starts >= ends) return setError('Confira os horários da feira.');
      if (dateMode === 'weekly' && (!firstDay || firstDay < today() || !lastDay || lastDay < firstDay || !weekdays.length))
        return setError('Informe o período e os dias da semana da feira.');
      if (dateMode === 'custom' && (!customDays.length || customDays.some(day => !day || day < today()) || new Set(customDays).size !== customDays.length))
        return setError('Selecione datas futuras, sem repetir a mesma data.');
    }

    setBusy(true); setError('');

    const values: ProfileDraft = { name, description, category, city_id: city.id, phone: normalized, photos,

      published: true, address, lat: point?.lat, lng: point?.lng,

      avatar, categories: vendorCategories, ...(kind === 'vendor' ? { instagram: handle, owner_name: ownerName.trim() } : {}) };

    try {
      const id = kind === 'market' && !initial ? await api.registerMarket(values, {
        mode: dateMode, first_day: firstDay, last_day: lastDay, weekdays, days: customDays, starts, ends,
      }) : await api.saveProfile(kind, initial?.id ?? null, values);
      done(id);
    }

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
    <CityField city={city} onChange={value => { ++locationRevision.current; setLocationBusy(false); setCity(value); setPoint(null); setLookupPoint(undefined); setShowMap(true); }} />

    <SectionHeading>Sobre o perfil</SectionHeading>
    <Field icon="text-box-outline" label="Descrição" value={description} onChangeText={setDescription} multiline maxLength={1500} />

    {<View style={ui.field}>

      <SectionHeading>Categorias</SectionHeading>

      <View style={circuit.row}>{categoryKeys.map(key => <Chip key={key} icon={categoryIcons[key]} label={categories[key]} selected={vendorCategories.includes(key)}

        onPress={() => setVendorCategories(current => current.includes(key) ? current.filter(value => value !== key) : [...current, key])} />)}</View>

    </View>}

    {kind === 'market' && <>

      <Field icon="map-marker-outline" label="Endereço da feira" value={address} onChangeText={value => {
        ++locationRevision.current; setLocationBusy(false); setAddress(value); setAddressSearch(value);
      }} maxLength={160} />

      <Button variant="secondary" icon="crosshairs-gps" busy={locationBusy} onPress={() => void locateMarket()}>Usar meu endereço atual</Button>
      <ErrorText>{locationError}</ErrorText>
      <Text style={ui.small}>Confira o endereço sugerido e ajuste o ponto no mapa, se necessário.</Text>
      {(city || point) && showMap && <MapPicker key={(city?.id ?? 'gps') + '/' + mapVersion} city={city} point={point} onChange={value => { ++locationRevision.current; setLocationBusy(false); setPoint(value); setLookupPoint(value); setLocationError(''); }} />}

    </>}

    <PhotoField profile photos={photos} onChange={setPhotos} onWorking={setPhotoBusy} disabled={busy || avatarBusy}

      title={kind === 'vendor' ? 'Fotos dos produtos' : undefined}

      hint={kind === 'vendor' ? 'Adicione até dez fotos dos produtos do seu negócio.' : undefined} />

    {kind === 'market' && !initial && <>
      <SectionHeading>Datas e horários da feira</SectionHeading>
      <View style={circuit.row}>
        <Chip label="Agenda semanal" icon="calendar-sync" selected={dateMode === 'weekly'} onPress={() => setDateMode('weekly')} />
        <Chip label="Datas personalizadas" icon="calendar-plus" selected={dateMode === 'custom'} onPress={() => setDateMode('custom')} />
      </View>
      {dateMode === 'weekly' ? <>
        <DateField label="Primeira data" min={today()} value={firstDay} onChange={setFirstDay} />
        <DateField label="Última data" min={firstDay || today()} value={lastDay} onChange={setLastDay} />
        <Text style={ui.label}>Dias da semana</Text>
        <View style={circuit.row}>{['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((label, day) =>
          <Chip key={day} label={label} selected={weekdays.includes(day)} onPress={() => setWeekdays(current => current.includes(day) ? current.filter(item => item !== day) : [...current, day])} />)}</View>
      </> : <>
        {customDays.map((day, index) => <View key={index} style={{ gap: 8 }}>
          <DateField label={'Data ' + (index + 1)} min={today()} value={day} onChange={value => setCustomDays(current => current.map((item, i) => i === index ? value : item))} />
          {customDays.length > 1 && <Button variant="danger" onPress={() => setCustomDays(current => current.filter((_, i) => i !== index))}>Remover data</Button>}
        </View>)}
        <Button variant="secondary" icon="calendar-plus" disabled={customDays.length >= 60} onPress={() => setCustomDays(current => [...current, ''])}>Adicionar data</Button>
      </>}
      <Field icon="clock-outline" label="Início (HH:MM)" value={starts} onChangeText={setStarts} maxLength={5} />
      <Field icon="clock-outline" label="Fim (HH:MM)" value={ends} onChangeText={setEnds} maxLength={5} />
    </>}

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
      <Pressable key={event.occurrence_id+event.profile.id} accessibilityRole="button" onPress={() =>
        vendor && event.opening ? listing(event.market_id,event.opening,event.day) : open('market',event.market_id)}
        style={({ pressed }) => [dashboardStyles.event, pressed && ui.pressed]}>
        <View style={dashboardStyles.eventIcon}><Icon name="calendar-blank-outline" size={22} tint={color.green} /></View>
        <View style={dashboardStyles.eventContent}>
          <Text style={dashboardStyles.eventTitle}>{event.market}</Text>
          <Text style={ui.small}>{dateAndTime(event.day,event.starts,event.ends)}</Text>
        </View>
        <View style={dashboardStyles.eventChevron}><Icon name="chevron-right" size={18} tint={color.green} /></View>
      </Pressable>)}

    {result.value?.events.length === 0 && <Text style={ui.body}>Nenhum evento confirmado.</Text>}

    {!calendarOnly && (result.value?.events.length ?? 0)>3 && <Button variant="secondary" onPress={vendor ? calendar : () => setExpanded(value=>!value)}>

      {vendor ? 'Ver meu calendário' : expanded ? 'Ver menos' : 'Ver todos'}

    </Button>}

    {vendor && !calendarOnly && nearby}
  </>;

}

const dashboardStyles = StyleSheet.create({
  event: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18,
    backgroundColor: color.white, borderWidth: 1, borderColor: color.border, shadowColor: color.ink,
    shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.05, shadowRadius: 10, elevation: 1 },
  eventIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: color.light, alignItems: 'center', justifyContent: 'center' },
  eventContent: { flex: 1, minWidth: 0, gap: 3 },
  eventTitle: { color: color.ink, fontSize: 16, lineHeight: 21, fontWeight: '800' },
  eventChevron: { width: 30, height: 30, borderRadius: 15, backgroundColor: color.surface, alignItems: 'center', justifyContent: 'center' },
});

