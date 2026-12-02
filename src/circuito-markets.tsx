import { readDevicePoint } from './circuito-location';
import { findAddress, reverseAddress } from './circuito-geocoding';
import { useDefaultCity } from './circuito-preferences';
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';

import { ActivityIndicator, Image, Pressable, ScrollView, Share, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { api, categories, errorMessage, type Category, type DateRosterListing, type Kind, type Market, type MarketDate, type Profile,

  type OpeningCategory, type ProfileDraft, type Vendor, type VendorAppearance, type VisitFilters } from './circuito-api';

import { categoryIcons, categoryKeys, CategoryField, CategoryTags, CityField, dateAndTime, EntityCard, feeLabel, FormActions, NetworkState, openUrl, Panel, PhoneField, PhotoStrip,

  ProfileSummary, RatingSummary, styles as circuit, time, today, useResource, validTime } from './circuito-ui';

import { DateField } from './calendar';

import { MapPicker } from './map';

import { instagramUrl, normalizeInstagram, normalizePhone, normalizeSearch, photoUri, type City, type Point, validPoint, mapsUrl } from './model';

import { chooseAvatar, PhotoField } from './photos';

import { PendingApprovalTag, StatusTag } from './circuito-participation';

import { Avatar, Button, Chip, color, Empty, ErrorText, Field, Icon, IconButton, PickerField, SectionHeading, Sheet, styles as ui } from './ui';

type OpenEntity = (kind: Kind, id: string) => void;

const marketPoint = (market: Market): Point | null => market.lat != null && market.lng != null

  ? { lat: market.lat, lng: market.lng } : market.pin_lat != null && market.pin_lng != null

    ? { lat: market.pin_lat, lng: market.pin_lng } : null;

function upcomingLineupLabel(date: MarketDate) {
  const weekday = new Intl.DateTimeFormat('pt-BR', { weekday: 'long' }).format(new Date(date.day + 'T12:00:00'));
  const [hour, minute] = date.starts.split(':');
  const clock = `${Number(hour)}h${minute && minute !== '00' ? minute : ''}`;
  const feminine = weekday === 'quarta-feira' || weekday === 'quinta-feira' || weekday === 'sexta-feira' || weekday === 'segunda-feira' || weekday === 'terça-feira';
  return `${feminine ? 'Nesta próxima' : 'Neste próximo'} ${weekday}, a partir das ${clock}`;
}

function profileShareLink(kind: Kind, id: string) {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://comabem-3dm.pages.dev';
  return `${origin}/?profile=${kind}&id=${encodeURIComponent(id)}`;
}

export function Explore({ open, openCategories, filters, change, chooseCity, locate, locating, locationError, revision, compact = false }: {

  open: OpenEntity; filters: VisitFilters; change: (update: (current: VisitFilters) => VisitFilters) => void;

  compact?: boolean; openCategories: () => void;
  chooseCity: (city?: City) => void; locate: () => Promise<void>; locating: boolean; locationError: string; revision: number;

}) {

  const [view, setView] = useState<'list' | 'map'>('list');
  const { width: screenWidth } = useWindowDimensions();

  const [filtering, setFiltering] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedMap, setSelectedMap] = useState<Market>();

  const [pageError, setPageError] = useState('');

  const [extra, setExtra] = useState<{ key: string; markets: Market[]; more: boolean }>();

  const [moreBusy, setMoreBusy] = useState(false);

  const key = JSON.stringify(filters) + '/' + revision;

  const load = useCallback(() => api.markets(filters), [filters]);

  const result = useResource(load, revision);

  const loaded = [...(result.value ?? []), ...(extra?.key === key ? extra.markets : [])];
  const query = normalizeSearch(search);
  const matches = query ? loaded.filter(market => normalizeSearch([
    market.name, market.city.name, market.city.state, ...(market.categories ?? [market.category]).map(category => categories[category]),
  ].join(' ')).includes(query)) : loaded;

  const more = extra?.key === key ? extra.more : result.value?.length === 30;

  const centerCity = filters.city ?? matches[0]?.city;

  const markers = matches.flatMap(market => market.pin_lat != null && market.pin_lng != null ? [{

    id: market.id, name: market.name, point: { lat: market.pin_lat, lng: market.pin_lng }, onPress: () => setSelectedMap(market),

  }] : []);

  async function loadMore() {

    setMoreBusy(true);

    setPageError('');

    try {

      const next = await api.markets(filters, loaded.length);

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
      <Field icon="magnify" label="Buscar feiras" value={search} onChangeText={setSearch} />
      <ErrorText>{locationError}</ErrorText>
    </View> : <Panel>

      <View style={brandStyles.exploreBrandRow}>
      <View style={[brandStyles.hero, { flex: 1, minWidth: 0 }]}>
        <View style={brandStyles.eyebrow}><Icon name="map-marker-radius-outline" size={16} tint={color.green} /><Text style={brandStyles.eyebrowText}>DESCUBRA PERTO DE VOCÊ</Text></View>
        <Text accessibilityRole="header" style={ui.heading}>Feiras próximas</Text>
        <Text style={ui.body}>Encontre feiras, sabores e experiências na sua região.</Text>
      </View>
      <Image source={require('../assets/comabem-artwork.png')} resizeMode="contain" accessibilityLabel="ComaBem"
        style={{ width: screenWidth < 600 ? 76 : 136, height: screenWidth < 600 ? 110 : 154, flexShrink: 0 }} />
      </View>

      {locationControls}
      <Field icon="magnify" label="Buscar feiras, cidades ou categorias" value={search} onChangeText={setSearch} />

      {filters.point && <Text accessibilityLiveRegion="polite" style={ui.small}>Usando sua localização atual.</Text>}

      <ErrorText>{locationError}</ErrorText>

    </Panel>}

    <Pressable accessibilityRole="button" onPress={openCategories}
      style={({ pressed }) => [brandStyles.categoryShortcut, pressed && ui.pressed]}>
      <View style={brandStyles.categoryShortcutIcon}><Icon name="view-grid-outline" size={24} tint={color.green} /></View>
      <View style={{ flex: 1 }}><Text style={brandStyles.shortcutTitle}>Explorar categorias</Text>
        <Text style={ui.small}>Comidas, artesanato, música e mais</Text></View>
      <Icon name="chevron-right" size={20} tint={color.green} />
    </Pressable>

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

    {view === 'map' && selectedMap && <EntityCard item={selectedMap}
      subtitle={selectedMap.next_day ? dateAndTime(selectedMap.next_day, selectedMap.starts ?? '', selectedMap.ends ?? '') : undefined}
      onPress={() => open('market', selectedMap.id)} />}

    {view === 'map' && matches.length > 0 && markers.length === 0 && <Text style={ui.body}>As feiras encontradas ainda não têm pontos no mapa.</Text>}

    {view === 'list' && matches.map(market => <DiscoveryMarketCard key={market.id} market={market} onPress={() => open('market', market.id)} />)}

    {more && <Button variant="secondary" busy={moreBusy} onPress={() => void loadMore()}>Ver mais feiras</Button>}

    <ErrorText>{pageError}</ErrorText>

  </>;

}

const brandStyles = StyleSheet.create({
  exploreBrandRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  hero: { gap: 6, paddingVertical: 6 },
  eyebrow: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: color.light,
    borderRadius: 14, paddingHorizontal: 9, paddingVertical: 5 },
  eyebrowText: { color: color.green, fontSize: 11, fontWeight: '800', letterSpacing: 0.7 },
  compactHeader: { gap: 10, padding: 16, borderRadius: 20, backgroundColor: color.white, borderWidth: 1, borderColor: color.border },
  categoryShortcut: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 20,
    backgroundColor: '#FFF0CC', borderWidth: 1, borderColor: '#F6DFA4' },
  categoryShortcutIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: color.white, alignItems: 'center', justifyContent: 'center' },
  shortcutTitle: { color: color.ink, fontSize: 16, lineHeight: 21, fontWeight: '800' },
  categoryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  categoryTile: { width: '48%', minHeight: 138, borderRadius: 22, padding: 16, justifyContent: 'space-between' },
  categoryTileIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.72)', alignItems: 'center', justifyContent: 'center' },
  categoryTileText: { color: color.ink, fontSize: 16, lineHeight: 20, fontWeight: '800' },
  discoveryCard: { minHeight: 142, flexDirection: 'row', gap: 13, padding: 12, borderRadius: 22, backgroundColor: color.white,
    borderWidth: 1, borderColor: color.border, alignItems: 'center', shadowColor: color.ink,
    shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  discoveryImage: { width: 112, height: 118, borderRadius: 18, backgroundColor: color.light },
  discoveryPlaceholder: { width: 112, height: 118, borderRadius: 18, backgroundColor: color.light, alignItems: 'center', justifyContent: 'center' },
  discoveryContent: { flex: 1, minWidth: 0, gap: 4 },
  discoveryTitle: { color: color.ink, fontSize: 18, lineHeight: 22, fontWeight: '800' },
  discoveryMeta: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  discoveryDate: { color: color.green, fontSize: 13, lineHeight: 18, fontWeight: '700' },
  discoveryArrow: { width: 30, height: 30, borderRadius: 15, backgroundColor: color.light, alignItems: 'center', justifyContent: 'center' },
});

const categorySurfaces = ['#FADDE3', '#DCE9FF', '#FFE2C6', '#E9DDF5', '#E1EBCF', '#D8EEE8'];

export function CategoryBrowser({ choose }: { choose: (category: Category) => void }) {
  return <>
    <Text accessibilityRole="header" style={ui.heading}>Categorias</Text>
    <Text style={ui.body}>Encontre feiras pelo tipo de experiência que você procura.</Text>
    <View style={brandStyles.categoryGrid}>{categoryKeys.map((key, index) => <Pressable key={key}
      accessibilityRole="button" onPress={() => choose(key)} style={({ pressed }) => [brandStyles.categoryTile,
        { backgroundColor: categorySurfaces[index % categorySurfaces.length] }, pressed && ui.pressed]}>
      <View style={brandStyles.categoryTileIcon}><Icon name={categoryIcons[key]} size={30} tint={color.ink} /></View>
      <Text style={brandStyles.categoryTileText}>{categories[key]}</Text>
    </Pressable>)}</View>
  </>;
}

function DiscoveryMarketCard({ market, onPress }: { market: Market; onPress: () => void }) {
  const dateText = (market.next_day ? dateAndTime(market.next_day, market.starts ?? '', market.ends ?? '') : '') +
    (market.distance != null ? ' · ' + market.distance.toLocaleString('pt-BR') + ' km' : '');
  return <Pressable accessibilityRole="button" onPress={onPress}
    style={({ pressed }) => [brandStyles.discoveryCard, pressed && ui.pressed]}>
    {market.cover ? <Image source={{ uri: photoUri(market.cover) }} resizeMode="cover" style={brandStyles.discoveryImage} /> :
      <View style={brandStyles.discoveryPlaceholder}><Icon name={categoryIcons[market.category]} size={34} tint={color.green} /></View>}
    <View style={brandStyles.discoveryContent}>
      <Text style={brandStyles.discoveryTitle}>{market.name}</Text>
      <RatingSummary value={market.rating} />
      <View style={brandStyles.discoveryMeta}><Icon name="map-marker-outline" size={15} tint={color.muted} />
        <Text style={ui.small}>{market.city.name} · {market.city.state}</Text></View>
      <CategoryTags values={market.categories ?? [market.category]} />
      {!!dateText && <Text style={brandStyles.discoveryDate}>{dateText}</Text>}
    </View>
    <View style={brandStyles.discoveryArrow}><Icon name="chevron-right" size={19} tint={color.green} /></View>
  </Pressable>;
}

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

type ManageMarket = (action: 'schedule' | 'date' | 'opening', market: Market, date?: MarketDate, specificDateOnly?: boolean, category?: Category) => void;

export function EntityDetail({ kind, id, signedIn, revision, login, open, edit, manage, showParticipations, showListing, showRoster, rosterOnly, initialDate, initialCategory, initialStatus, vendorMode = false, adminMode = false, back }: {

  kind: Kind; id: string; signedIn: boolean; revision: number; login?: () => void; vendorMode?: boolean;

  open: OpenEntity; edit: (item: Profile) => void; manage: ManageMarket;

  showParticipations: (id: string, section: 'openings' | 'entries') => void;

  showRoster: (id: string, dateId?: string, category?: Category, status?: DateRosterListing['status']) => void; rosterOnly: boolean; initialDate?: string; initialCategory?: Category;
  initialStatus?: DateRosterListing['status'];

  showListing: (marketId: string, openingId: string, day: string) => void;

  back?: () => void;
  adminMode?: boolean;

}) {

  const load = useCallback(() => kind === 'market' ? api.market(id) : api.vendor(id), [id, kind]);

  const result = useResource<Market | Vendor | null>(load, revision);

  const [chosen, setChosen] = useState(initialDate);

  const [showAllDates, setShowAllDates] = useState(false);
  const [marketTab, setMarketTab] = useState<'info' | 'dates' | 'gallery' | 'reviews'>('info');
  const [showAllAppearances, setShowAllAppearances] = useState(false);

  const [removing, setRemoving] = useState<{ date: string; vendor: string }>();

  const [removeBusy, setRemoveBusy] = useState(false);

  const [removeError, setRemoveError] = useState('');
  const [replacementDate, setReplacementDate] = useState<MarketDate>();

  const [canceledAppearance, setCanceledAppearance] = useState('');
  const [uploadProducts, setUploadProducts] = useState(false);
  const [editingProduct, setEditingProduct] = useState<string>();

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

  const summaryMarket = kind === 'market' ? profile as Market | null | undefined : undefined;
  const summaryDate = summaryMarket?.dates?.find(item => item.id === chosen) ?? summaryMarket?.dates?.[0];
  const summaryDateId = adminMode && summaryMarket?.owned && !rosterOnly ? summaryDate?.id : undefined;
  const loadCategoryRoster = useCallback(() => summaryDateId ? api.dateRoster(summaryDateId) : Promise.resolve([]), [summaryDateId]);
  const categoryRoster = useResource(loadCategoryRoster, revision);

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

      {lineupVendorActions(item)}

    </>;

  }

  function lineupVendorActions(item: Profile) {

    return <>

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
    const primaryActions = <View style={marketProfileStyles.quickActions}>
        {profile.owned ? <Button icon="pencil-outline" onPress={() => edit(profile)}>Editar e administrar feira</Button> :
          signedIn && vendorMode && market.can_view_openings ? <Button icon="bullhorn-outline"
          onPress={() => showParticipations(market.id, 'openings')}>Ver anúncios para expositores</Button>
          : <Button icon="directions" onPress={() => openUrl(mapsUrl({ cityId: market.city.id, address: market.address,
            point: marketPoint(market) }, [market.city]))}>Como chegar</Button>}
        {(profile.owned || (signedIn && vendorMode && market.can_view_openings)) && <Button variant="secondary" icon="directions"
          onPress={() => openUrl(mapsUrl({ cityId: market.city.id, address: market.address, point: marketPoint(market) }, [market.city]))}>Como chegar</Button>}
      </View>;

    const about = <View style={marketProfileStyles.flatSection}>
      <View style={marketProfileStyles.dataRow}>
        <View style={marketProfileStyles.dataIcon}><Icon name="map-marker-outline" size={20} tint={color.green} /></View>
        <View style={marketProfileStyles.dataContent}>
          <Text style={marketProfileStyles.dataLabel}>Endereço</Text>
          <Text style={ui.body}>{market.address}</Text>
          {marketPoint(market) && <View style={marketProfileStyles.locationMap}>
            <MapPicker key={`${marketPoint(market)?.lat}/${marketPoint(market)?.lng}`} city={market.city} point={marketPoint(market)} />
          </View>}
        </View>
      </View>
      <View style={marketProfileStyles.dataRow}>
        <View style={marketProfileStyles.dataIcon}><Icon name="text-box-outline" size={20} tint={color.green} /></View>
        <View style={marketProfileStyles.dataContent}>
          <Text style={marketProfileStyles.dataLabel}>Sobre a feira</Text>
          <Text style={ui.body}>{profile.description || 'Esta feira ainda não adicionou uma descrição.'}</Text>
        </View>
      </View>
    </View>;

    const gallery = profile.photos?.length ? <PhotoStrip photos={profile.photos} /> :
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
      {date ? <View style={marketProfileStyles.flatSection}>
        <View style={marketProfileStyles.dateHeading}>
          <View style={marketProfileStyles.dataIcon}><Icon name="calendar-blank-outline" size={20} tint={color.green} /></View>
          <Text style={ui.label}>{dateAndTime(date.day, date.starts, date.ends)}</Text>
        </View>
        {date.canceled && <StatusTag warning>Data cancelada</StatusTag>}
        {!date.canceled && (date.lineup.length ? <View style={marketProfileStyles.vendorGrid}>{date.lineup.map(item =>
          <View key={item.id} style={marketProfileStyles.vendorGridItem}>
            <VendorGridCard item={item} open={() => open('vendor', item.id)} />
            {lineupVendorActions(item)}
          </View>)}</View> :
          <Text style={ui.body}>Nenhum expositor confirmado para esta data.</Text>)}
        {!date.canceled && market.owned && <>
          <Button variant="secondary" onPress={() => manage('date', market, date)}>Editar data</Button>
          <Button variant="secondary" onPress={() => manage('opening', market, date)}>Criar vaga para expositor</Button>
        </>}
      </View> : <Empty icon="calendar-blank-outline" title="Nenhuma data futura" body="As próximas datas da feira aparecerão aqui." />}
    </>;

    const reviews = profile.owned ? <View style={marketProfileStyles.flatSection}>
      <RatingSummary value={profile.rating} />
      <Text style={ui.body}>As avaliações recebidas pela feira são exibidas no perfil público.</Text>
    </View> : <Feedback profile={profile} kind="market" signedIn={signedIn} login={login} reload={result.reload} />;

    const tabs: { id: typeof marketTab; label: string }[] = [
      { id: 'info', label: 'Informações' }, { id: 'dates', label: 'Expositores' },
      { id: 'gallery', label: 'Galeria' }, { id: 'reviews', label: 'Avaliações' },
    ];

    return <View style={marketProfileStyles.page}>
      <View style={marketProfileStyles.hero}>
        {profile.hero_photos?.length ? <MarketHeroGallery photos={profile.hero_photos} /> : profile.cover || profile.photos?.length ? <MarketHeroGallery photos={[...new Set([profile.cover, ...(profile.photos ?? [])].filter((photo): photo is string => !!photo))]} /> :
          <View style={marketProfileStyles.heroPlaceholder}><Icon name={categoryIcons[profile.category]} size={64} tint={color.green} />
            <Text style={marketProfileStyles.heroPlaceholderText}>{categories[profile.category]}</Text></View>}
        {!!back && <View style={marketProfileStyles.heroBack}><IconButton name="arrow-left" label="Voltar" onPress={back} /></View>}
        <View style={marketProfileStyles.heroShare}><IconButton name="share-variant-outline" label="Compartilhar" onPress={() => void Share.share({
          title: profile.name, message: `${profile.name} — ${market.city.name}, ${market.city.state}\n${profileShareLink('market', profile.id)}`,
        }).catch(() => undefined)} /></View>
      </View>
      <View style={marketProfileStyles.sheet}>
        <Text style={marketProfileStyles.categoryEyebrow}>{categories[profile.category].toUpperCase()}</Text>
        <Text accessibilityRole="header" style={marketProfileStyles.marketName}>{profile.name}</Text>
        <View style={marketProfileStyles.marketMeta}>
          <View style={marketProfileStyles.ratingPill}><Icon name="star" size={20} tint={color.orange} />
            <Text style={marketProfileStyles.ratingValue}>{profile.rating.average?.toLocaleString('pt-BR', { minimumFractionDigits: 1 }) ?? '—'}</Text>
            <Text style={ui.small}>({profile.rating.count} {profile.rating.count === 1 ? 'avaliação' : 'avaliações'})</Text></View>
          {!!date?.lineup.length && <View style={marketProfileStyles.avatarStack}>{date.lineup.slice(0, 3).map((item, index) =>
            <View key={item.id} style={[marketProfileStyles.stackedAvatar, index > 0 && { marginLeft: -12 }]}>
              <Avatar name={item.name} photo={item.cover} size={42} />
            </View>)}</View>}
        </View>
        <View style={marketProfileStyles.locationLine}><Icon name="map-marker-outline" size={17} tint={color.muted} />
          <Text style={ui.body}>{market.city.name} · {market.city.state}</Text></View>
        {primaryActions}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={marketProfileStyles.tabs}>
          {tabs.map(item => <Pressable key={item.id} accessibilityRole="tab" accessibilityState={{ selected: marketTab === item.id }}
            onPress={() => setMarketTab(item.id)} style={[marketProfileStyles.tab, marketTab === item.id && marketProfileStyles.tabActive]}>
            <Text style={[marketProfileStyles.tabText, marketTab === item.id && marketProfileStyles.tabTextActive]}>{item.label}</Text>
          </Pressable>)}
        </ScrollView>
        <View style={marketProfileStyles.tabContent}>
          {marketTab === 'info' && <>
            {about}
            {date && <Text style={ui.label}>{upcomingLineupLabel(date)}</Text>}
            {summaryDateId && <NetworkState {...categoryRoster} retry={categoryRoster.reload} />}
            {date && !date.canceled && (date.lineup.length || (market.owned && adminMode)) ?
              (['music', 'food', 'retail', 'crafts', 'entertainment', 'other'] as Category[]).map(category => {
                const vendors = date.lineup.filter(item => (item.categories ?? [item.category]).includes(category));
                const listings = (categoryRoster.value ?? []).filter(item => item.category === category || item.category === 'any');
                const openListings = listings.filter(item => item.status === 'open');
                const openCount = new Set(openListings.map(item => item.opening_id)).size;
                const confirmedCount = listings.filter(item => item.status === 'confirmed').length || vendors.length;
                const pendingCount = [...new Set(openListings.map(item => item.opening_id))].reduce((total, opening) =>
                  total + Math.max(...listings.filter(item => item.opening_id === opening).map(item => item.pending_approvals ?? 0),
                    listings.filter(item => item.opening_id === opening && item.status === 'applied').length), 0);
                if (!vendors.length && !(market.owned && adminMode)) return null;
                return <View key={category}>
                  <SectionHeading>{categories[category]}</SectionHeading>
                  <ScrollView nestedScrollEnabled style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 10, paddingVertical: 4 }}
                    accessibilityLabel={`Expositores confirmados: ${categories[category]}`}>
                    <View style={marketProfileStyles.vendorGrid}>{vendors.map(item =>
                      <View key={item.id} style={marketProfileStyles.vendorGridItem}><VendorGridCard item={item} open={() => open('vendor', item.id)} /></View>)}
                    </View>
                  </ScrollView>
                  {market.owned && adminMode && <View style={marketProfileStyles.adminActionGrid}>
                      <Pressable accessibilityRole="button" accessibilityLabel={`Criar vaga para expositor: ${categories[category]}`}
                        onPress={() => manage('opening', market, date, false, category)}
                        style={({ pressed }) => [marketProfileStyles.adminActionTile, { backgroundColor: color.light }, pressed && ui.pressed]}>
                        <Icon name="plus-circle-outline" size={28} />
                        <Text style={[ui.label, { textAlign: 'center' }]}>Criar vaga</Text>
                      </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Vagas abertas: ${categories[category]}, ${openCount}, ${pendingCount} aprovações pendentes`}
                    onPress={() => showRoster(market.id, date.id, category, 'open')}
                    style={({ pressed }) => [marketProfileStyles.adminActionTile, pressed && ui.pressed]}>
                    <Icon name="bullhorn-outline" size={28} />
                    <Text style={[ui.label, { textAlign: 'center' }]}>Vagas abertas</Text>
                    <Text style={ui.sectionTitle}>{openCount}</Text>
                    {pendingCount > 0 && <View style={marketProfileStyles.pendingBadge}><Text style={marketProfileStyles.pendingBadgeText}>{pendingCount} {pendingCount === 1 ? 'pendente' : 'pendentes'}</Text></View>}
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Confirmados: ${categories[category]}, ${confirmedCount}`}
                    onPress={() => showRoster(market.id, date.id, category, 'confirmed')}
                    style={({ pressed }) => [marketProfileStyles.adminActionTile, pressed && ui.pressed]}>
                    <Icon name="account-check-outline" size={28} />
                    <Text style={[ui.label, { textAlign: 'center' }]}>Confirmados</Text>
                    <Text style={ui.sectionTitle}>{confirmedCount}</Text>
                  </Pressable>
                  </View>}
                </View>;
              }) : <Text style={ui.body}>Nenhum expositor confirmado para esta data.</Text>}
          </>}
          {marketTab === 'dates' && agenda}
          {marketTab === 'gallery' && gallery}
          {marketTab === 'reviews' && reviews}
        </View>
      </View>
      {replacementDate && <Sheet title="Criar anúncio de substituição?" onClose={() => setReplacementDate(undefined)}>
        <Text style={ui.body}>Expositor removido somente de {dateAndTime(replacementDate.day, replacementDate.starts, replacementDate.ends)}. Deseja criar um anúncio para encontrar um substituto nesta data?</Text>
        <Button onPress={() => {
          const selectedDate = replacementDate;
          setReplacementDate(undefined);
          manage('opening', market, selectedDate, true);
        }}>Criar anúncio para esta data</Button>
        <Button variant="secondary" onPress={() => setReplacementDate(undefined)}>Agora não</Button>
      </Sheet>}
    </View>;
  }

  if (vendor && !rosterOnly) return <View style={marketProfileStyles.page}>
    <View style={marketProfileStyles.hero}>
      {profile.hero_photos?.length ? <MarketHeroGallery photos={profile.hero_photos} /> : profile.cover ? <Image source={{ uri: photoUri(profile.cover) }} resizeMode="cover" style={marketProfileStyles.heroImage} /> :
        <View style={marketProfileStyles.heroPlaceholder}><Icon name={categoryIcons[profile.category]} size={64} tint={color.green} /></View>}
      {!!back && <View style={marketProfileStyles.heroBack}><IconButton name="arrow-left" label="Voltar" onPress={back} /></View>}
      <View style={marketProfileStyles.heroShare}><IconButton name="share-variant-outline" label="Compartilhar" onPress={() => void Share.share({ title: profile.name,
        message: `${profile.name} — ${profile.city.name}, ${profile.city.state}\n${profileShareLink('vendor', profile.id)}` }).catch(() => undefined)} /></View>
    </View>
    <View style={marketProfileStyles.sheet}>
      <Text style={marketProfileStyles.categoryEyebrow}>{categories[profile.category].toUpperCase()}</Text>
      <Text accessibilityRole="header" style={marketProfileStyles.marketName}>{profile.name}</Text>
      <RatingSummary value={profile.rating} />
      <View style={marketProfileStyles.locationLine}><Icon name="map-marker-outline" size={17} tint={color.muted} /><Text style={ui.body}>{profile.city.name} · {profile.city.state}</Text></View>
      <CategoryTags values={profile.categories ?? [profile.category]} />
      {profile.owned && <Button icon="pencil-outline" onPress={() => edit(profile)}>Editar expositor</Button>}
      {profile.owned && <Button variant="secondary" icon="image-plus" onPress={() => { setEditingProduct(undefined); setUploadProducts(true); }}>Adicionar / editar fotos</Button>}
      {uploadProducts && <ProductUpload profile={profile} editingPhoto={editingProduct} close={() => setUploadProducts(false)} saved={() => { setUploadProducts(false); result.reload(); }} />}
      {vendor.instagram && signedIn && <Button variant="secondary" social="instagram" onPress={() => openUrl(instagramUrl(vendor.instagram!))}>@{vendor.instagram}</Button>}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={marketProfileStyles.tabs}>
        {([{ id: 'info', label: 'Informações' }, { id: 'dates', label: 'Agenda' }, { id: 'gallery', label: 'Galeria' }, { id: 'reviews', label: 'Avaliações' }] as const).map(item =>
          <Pressable key={item.id} accessibilityRole="tab" accessibilityState={{ selected: marketTab === item.id }} onPress={() => setMarketTab(item.id)}
            style={[marketProfileStyles.tab, marketTab === item.id && marketProfileStyles.tabActive]}><Text style={[marketProfileStyles.tabText, marketTab === item.id && marketProfileStyles.tabTextActive]}>{item.label}</Text></Pressable>)}
      </ScrollView>
      <View style={marketProfileStyles.tabContent}>
        {marketTab === 'info' && <View style={marketProfileStyles.flatSection}><Text style={ui.label}>Sobre o expositor</Text><Text style={ui.body}>{profile.description || 'Este expositor ainda não adicionou uma descrição.'}</Text></View>}
        {marketTab === 'info' && !!profile.photos?.length && <ProductCarousel profile={profile} />}
        {marketTab === 'gallery' && (profile.photos?.length ? <PhotoStrip photos={profile.photos} /> : <Empty title="Nenhuma foto publicada" body="As fotos dos produtos aparecerão aqui." />)}
        {marketTab === 'dates' && <>
          {!!canceledAppearance && <Text accessibilityLiveRegion="polite" style={ui.body}>{canceledAppearance}</Text>}
          {vendor.appearances?.length ? vendor.appearances.slice(0, showAllAppearances ? undefined : 3).map(item => <VendorDate key={item.occurrence_id} item={item}
            vendorId={vendor.owned ? vendor.id : undefined} open={() => open('market', item.market_id)} canceled={() => { setCanceledAppearance('Participação cancelada.'); result.reload(); }} />) : <Empty title="Nenhuma participação futura" body="As próximas feiras aparecerão aqui." />}
          {(vendor.appearances?.length ?? 0) > 3 && <Button variant="secondary" onPress={() => setShowAllAppearances(value => !value)}>{showAllAppearances ? 'Ver menos' : 'Ver mais'}</Button>}
        </>}
        {marketTab === 'reviews' && (profile.owned ? <View style={marketProfileStyles.flatSection}><RatingSummary value={profile.rating} /><Text style={ui.body}>Avaliações recebidas pelo expositor.</Text></View> : <Feedback profile={profile} kind="vendor" signedIn={signedIn} login={login} reload={result.reload} />)}
      </View>
    </View>
  </View>;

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

        {rosterOnly ? <DateRoster date={date} initialCategory={initialCategory} initialStatus={initialStatus} renderVendor={lineupVendor}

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

const marketProfileStyles = StyleSheet.create({
  page: { width: '100%', minWidth: 0 },
  hero: { height: 320, overflow: 'hidden', backgroundColor: color.light, position: 'relative' },
  heroImage: { width: '100%', height: '100%' },
  heroPlaceholder: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: color.light },
  heroPlaceholderText: { color: color.green, fontSize: 16, fontWeight: '800' },
  heroBack: { position: 'absolute', left: 16, top: 16 },
  heroShare: { position: 'absolute', right: 16, top: 16 },
  heroIndicator: { position: 'absolute', alignSelf: 'center', bottom: 42, width: 42, height: 5, borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.45)', overflow: 'hidden' },
  heroIndicatorActive: { width: 25, height: 5, borderRadius: 3, alignSelf: 'center', backgroundColor: color.white },
  sheet: { marginTop: -30, borderTopLeftRadius: 32, borderTopRightRadius: 32, paddingHorizontal: 20, paddingTop: 28,
    paddingBottom: 24, gap: 12, backgroundColor: color.paper, zIndex: 2 },
  categoryEyebrow: { color: color.green, fontSize: 13, lineHeight: 18, fontWeight: '900', letterSpacing: 1 },
  marketName: { color: color.ink, fontSize: 30, lineHeight: 36, fontWeight: '900', letterSpacing: -0.7 },
  marketMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  ratingPill: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 5 },
  ratingValue: { color: color.ink, fontSize: 18, lineHeight: 23, fontWeight: '900' },
  avatarStack: { flexDirection: 'row', alignItems: 'center', paddingRight: 2 },
  stackedAvatar: { borderWidth: 2, borderColor: color.paper, borderRadius: 23, backgroundColor: color.paper },
  locationLine: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  quickActions: { gap: 8 },
  tabs: { paddingTop: 8, borderBottomWidth: 1, borderBottomColor: color.border, gap: 22 },
  tab: { paddingVertical: 12, borderBottomWidth: 3, borderBottomColor: 'transparent' },
  tabActive: { borderBottomColor: color.green },
  tabText: { color: color.muted, fontSize: 15, lineHeight: 20, fontWeight: '700' },
  tabTextActive: { color: color.ink, fontWeight: '900' },
  tabContent: { paddingTop: 4, gap: 12 },
  flatSection: { gap: 16, paddingVertical: 4 },
  dataRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 11 },
  dataIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: color.light, alignItems: 'center', justifyContent: 'center' },
  dataContent: { flex: 1, minWidth: 0, gap: 2 },
  dataLabel: { color: color.ink, fontSize: 14, lineHeight: 19, fontWeight: '800' },
  locationMap: { marginTop: 10 },
  vendorGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'flex-start' },
  adminActionGrid: { flexDirection: 'row', gap: 8, alignItems: 'stretch', marginTop: 10 },
  adminActionTile: { flex: 1, minWidth: 0, minHeight: 150, alignItems: 'center', justifyContent: 'center', gap: 8,
    paddingHorizontal: 6, paddingVertical: 14, borderRadius: 14, backgroundColor: color.white, borderWidth: 1, borderColor: color.border },
  pendingBadge: { borderRadius: 10, paddingHorizontal: 5, paddingVertical: 4, backgroundColor: color.dangerSurface, maxWidth: '100%' },
  pendingBadgeText: { color: color.danger, fontSize: 12, lineHeight: 16, fontWeight: '800', textAlign: 'center' },
  vendorGridItem: { width: '48%', minWidth: 0, gap: 8 },
  vendorCard: { minHeight: 190, padding: 14, borderRadius: 20, borderWidth: 1, borderColor: color.border, overflow: 'hidden', position: 'relative',
    backgroundColor: color.white, alignItems: 'center', justifyContent: 'flex-start', gap: 8,
    shadowColor: color.ink, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.05, shadowRadius: 10, elevation: 1 },
  vendorName: { color: color.ink, fontSize: 16, lineHeight: 20, fontWeight: '800', textAlign: 'center' },
  vendorRating: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  vendorRatingText: { color: color.muted, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  dateHeading: { flexDirection: 'row', alignItems: 'center', gap: 9 },
});

function ProductCarousel({ profile, editPhoto }: { profile: Profile; editPhoto?: (photo: string) => void }) {
  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(0);
  return <View style={{ gap: 10 }} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
    <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false} scrollEventThrottle={16}
      onScroll={event => width && setIndex(Math.round(event.nativeEvent.contentOffset.x / width))}>
      {width > 0 && profile.photos?.map((photo, at) => <Pressable key={photo} disabled={!editPhoto} accessibilityRole={editPhoto ? 'button' : undefined}
        accessibilityLabel={editPhoto ? `Editar produto ${at + 1}` : `Produto ${at + 1}`} onPress={() => editPhoto?.(photo)}>
        <Image source={{ uri: photoUri(photo) }} resizeMode="cover" style={{ width, height: width / 1.8, borderRadius: 16 }} />
      </Pressable>)}
    </ScrollView>
    <Text style={ui.small}>{index + 1} / {profile.photos?.length}</Text>
    {!!profile.product_descriptions?.[index] && <Text style={ui.body}>{profile.product_descriptions[index]}</Text>}
  </View>;
}

function ProductUpload({ profile, close, saved, editingPhoto }: { profile: Profile; close: () => void; saved: () => void; editingPhoto?: string }) {
  const [photos, setPhotos] = useState(profile.photos ?? []);
  const [descriptions, setDescriptions] = useState(profile.product_descriptions ?? []);
  const [working, setWorking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState<'photos' | 'descriptions'>(editingPhoto ? 'descriptions' : 'photos');
  const [newPhotos, setNewPhotos] = useState<string[]>(editingPhoto ? [editingPhoto] : []);
  return <Sheet title={step === 'photos' ? '1. Selecionar fotos' : '2. Descrever produtos'} onClose={close}>
    {step === 'photos' ? <>
    {!!photos.length && <>
      <Text style={ui.body}>Toque em uma foto para editar o produto.</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {photos.map((photo, index) => <Pressable key={photo} accessibilityRole="button" accessibilityLabel={`Editar produto ${index + 1}`}
          onPress={() => { setNewPhotos([photo]); setStep('descriptions'); }} style={{ width: '30%', aspectRatio: 1 }}>
          <Image source={{ uri: photoUri(photo) }} resizeMode="cover" style={{ width: '100%', height: '100%', borderRadius: 12 }} />
        </Pressable>)}
      </View>
    </>}
    <PhotoField profile showPreviews={false} maxPhotos={100} photos={photos} onWorking={setWorking} disabled={busy} hint="Selecione fotos e descreva cada produto abaixo. Até 100 fotos."
      onChange={next => {
        setNewPhotos(current => [...current.filter(photo => next.includes(photo)), ...next.filter(photo => !photos.includes(photo))]);
        setDescriptions(next.map(photo => descriptions[photos.indexOf(photo)] ?? ''));
        setPhotos(next); setStep('descriptions');
      }} />
    {!!newPhotos.length && <Button disabled={working} onPress={() => setStep('descriptions')}>Continuar para descrições</Button>}
    </> : <>
    <Text style={ui.body}>Descreva os produtos das fotos selecionadas.</Text>
    {photos.map((photo, index) => newPhotos.includes(photo) ? <View key={photo} style={{ gap: 10, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: color.border }}>
      <Image source={{ uri: photoUri(photo) }} resizeMode="cover" accessibilityLabel={`Foto do produto ${index + 1}`}
        style={{ width: '100%', aspectRatio: 1.8, borderRadius: 14 }} />
      <Field label={`Descrição deste produto`} multiline value={descriptions[index] ?? ''} maxLength={2000}
        onChangeText={value => setDescriptions(current => photos.map((_, at) => at === index ? value : current[at] ?? ''))} />
      <Button variant="danger" icon="trash-can-outline" disabled={busy || working} onPress={() => {
        setPhotos(current => current.filter((_, at) => at !== index));
        setDescriptions(current => current.filter((_, at) => at !== index));
      }}>Remover produto</Button>
    </View> : null)}
    <ErrorText>{error}</ErrorText>
    <Button busy={busy} disabled={working} onPress={() => { setBusy(true); void api.saveProducts(profile.id, photos, descriptions).then(saved)
      .catch(failure => setError(errorMessage(failure))).finally(() => setBusy(false)); }}>Salvar fotos</Button>
    <Button variant="secondary" disabled={busy} onPress={() => setStep('photos')}>Voltar às fotos</Button>
    </>}
  </Sheet>;
}

function MarketHeroGallery({ photos }: { photos: string[] }) {
  const [width, setWidth] = useState(0);
  const [selected, setSelected] = useState(0);
  const gallery = useRef<ComponentRef<typeof ScrollView>>(null);
  return <View style={{ flex: 1 }} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
    <ScrollView ref={gallery} horizontal pagingEnabled showsHorizontalScrollIndicator={false} scrollEventThrottle={16}
      onScroll={event => { if (width) setSelected(Math.max(0, Math.min(photos.length - 1, Math.round(event.nativeEvent.contentOffset.x / width)))); }}>
      {width > 0 && photos.map((photo, index) => <Image key={photo} accessibilityLabel={`Foto da feira ${index + 1} de ${photos.length}`}
        source={{ uri: photoUri(photo) }} resizeMode="cover" style={{ width, height: 320 }} />)}
    </ScrollView>
    {photos.length > 1 && <View style={{ position: 'absolute', bottom: 42, alignSelf: 'center', flexDirection: 'row', gap: 7 }}>
      {photos.map((photo, index) => <Pressable key={photo} accessibilityRole="button" accessibilityLabel={`Ver foto ${index + 1}`}
        accessibilityState={{ selected: selected === index }} onPress={() => { setSelected(index); gallery.current?.scrollTo({ x: index * width, animated: true }); }}
        style={{ width: selected === index ? 24 : 10, height: 10, borderRadius: 5, backgroundColor: selected === index ? '#FFFFFF' : 'rgba(255,255,255,0.5)' }} />)}
    </View>}
  </View>;
}

function VendorGridCard({ item, open }: { item: Profile; open: () => void }) {
  const loadGallery = useCallback(() => item.photos?.length ? Promise.resolve(item) : api.vendor(item.id), [item]);
  const gallery = useResource(loadGallery);
  const background = item.photos?.[0] ?? gallery.value?.photos?.[0];
  const rating = item.rating.average == null ? 'Sem avaliações' :
    item.rating.average.toLocaleString('pt-BR', { minimumFractionDigits: 1 }) + ` · ${item.rating.count}`;
  return <Pressable accessibilityRole="button" accessibilityLabel={`Ver perfil de ${item.name}`} onPress={open}
    style={({ pressed }) => [{ gap: 9, paddingBottom: 8 }, pressed && { opacity: 0.72 }]}>
    <View style={{ width: '100%', aspectRatio: 1.65, borderRadius: 10, overflow: 'hidden', backgroundColor: color.light }}>
      {background ? <Image source={{ uri: photoUri(background) }} resizeMode="cover" style={{ width: '100%', height: '100%' }} /> :
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Icon name={categoryIcons[item.category]} size={36} /></View>}
    </View>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
      <Avatar name={item.name} photo={item.cover} size={30} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={1} style={{ color: color.ink, fontSize: 13, fontWeight: '800' }}>{item.name}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
          <Icon name="star" size={13} tint={color.goldInk} /><Text style={{ color: color.goldInk, fontSize: 12 }}>{rating}</Text>
        </View>
      </View>
    </View>
    {!!item.description && <Text numberOfLines={2} style={{ color: color.muted, fontSize: 13, lineHeight: 18 }}>{item.description}</Text>}
  </Pressable>;
}

const rosterFilters: { status: DateRosterListing['status']; label: string; empty: string }[] = [

  { status: 'open', label: 'Abertas', empty: 'Nenhuma vaga aberta para esta data.' },

  { status: 'confirmed', label: 'Confirmadas', empty: 'Nenhuma participação confirmada para esta data.' },

  { status: 'canceled', label: 'Canceladas', empty: 'Nenhuma vaga ou participação cancelada para esta data.' },

  { status: 'applied', label: 'Aprovações pendentes', empty: 'Nenhuma inscrição aguardando aprovação para esta data.' },

];

function DateRoster({ date, renderVendor, openListing, initialCategory, initialStatus }: {

  date: MarketDate; renderVendor: (vendor: Profile) => React.ReactNode; openListing: (id: string) => void;
  initialCategory?: Category;
  initialStatus?: DateRosterListing['status'];

}) {

  const [status, setStatus] = useState<DateRosterListing['status']>(initialStatus ?? 'confirmed');
  const [category, setCategory] = useState<Category | undefined>(initialCategory);

  const load = useCallback(() => api.dateRoster(date.id), [date.id]);

  const result = useResource(load);

  const rows = result.value?.filter(item => item.status === status && (!category || item.category === category || item.category === 'any'));

  return <>

    {result.value && <RosterCategorySummary listings={result.value} />}

    <View style={circuit.row}>
      <Text style={[ui.label, { width: '100%' }]}>Categoria</Text>
      <Chip label="Todas as categorias" selected={!category} onPress={() => setCategory(undefined)} />
      {categoryKeys.map(key => <Chip key={key} label={categories[key]} icon={categoryIcons[key]} selected={category === key} onPress={() => setCategory(key)} />)}
    </View>
    <View style={{ borderTopWidth: 1, borderTopColor: color.border, paddingTop: 16, marginTop: 8, gap: 10 }}>
    <Text style={ui.label}>Situação</Text>
    <View style={circuit.row}>{rosterFilters.map(filter => <Chip key={filter.status} label={filter.label}

      selected={filter.status === status} onPress={() => setStatus(filter.status)} />)}</View>
    </View>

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

function RosterCategorySummary({ listings }: { listings: DateRosterListing[] }) {
  const { width } = useWindowDimensions();
  const compact = width < 480;
  const summaryCategories: OpeningCategory[] = [...categoryKeys];
  if (listings.some(item => item.category === 'any' && item.status !== 'canceled')) {
    summaryCategories.push('any');
  }

  return <View style={rosterSummaryStyles.container}>
    <Text accessibilityRole="header" style={ui.sectionTitle}>Resumo por categoria</Text>
    <View style={[rosterSummaryStyles.row, rosterSummaryStyles.header]}>
      <Text style={[ui.small, rosterSummaryStyles.category]}>Categoria</Text>
      <Text accessibilityLabel="Confirmados" style={[ui.small, rosterSummaryStyles.cell]}>{compact ? 'Confirm.' : 'Confirmados'}</Text>
      <Text style={[ui.small, rosterSummaryStyles.cell]}>Abertas</Text>
      <Text accessibilityLabel="Pendentes" style={[ui.small, rosterSummaryStyles.cell]}>{compact ? 'Pend.' : 'Pendentes'}</Text>
    </View>
    {summaryCategories.map(key => {
      const categoryListings = listings.filter(item => item.category === key);
      const confirmed = categoryListings.filter(item => item.status === 'confirmed').length;
      const open = new Set(categoryListings.filter(item => item.status === 'open').map(item => item.opening_id)).size;
      const pending = categoryListings.filter(item => item.status === 'applied').length;
      const label = key === 'any' ? 'Qualquer categoria' : categories[key];
      return <View key={key} accessible accessibilityLabel={`${label}: ${confirmed} confirmados, ${open} vagas abertas, ${pending} aprovações pendentes`}
        style={rosterSummaryStyles.row}>
        <Text style={[ui.label, rosterSummaryStyles.category]}>{label}</Text>
        <Text style={[ui.label, rosterSummaryStyles.cell]}>{confirmed}</Text>
        <Text style={[ui.label, rosterSummaryStyles.cell]}>{open}</Text>
        <Text style={[ui.label, rosterSummaryStyles.cell, pending > 0 && { color: color.danger }]}>{pending}</Text>
      </View>;
    })}
  </View>;
}

const rosterSummaryStyles = StyleSheet.create({
  container: { gap: 2, marginBottom: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: color.border },
  header: { marginTop: 4, backgroundColor: color.surface },
  category: { flex: 1.8, minWidth: 0 },
  cell: { flex: 1, minWidth: 0, textAlign: 'center' },
});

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
  const [heroPhotos, setHeroPhotos] = useState(initial?.hero_photos ?? (kind === 'market' ? initial?.photos ?? [] : []));
  const [profileSection, setProfileSection] = useState<'identity' | 'details' | 'products' | 'hero' | 'schedule'>();
  const [productDescriptions, setProductDescriptions] = useState(initial?.product_descriptions ?? []);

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
      if (dateMode === 'weekly' && (!firstDay || firstDay < today() || (lastDay && lastDay < firstDay) || !weekdays.length))
        return setError('Informe o período e os dias da semana da feira.');
      if (dateMode === 'custom' && (!customDays.length || customDays.some(day => !day || day < today()) || new Set(customDays).size !== customDays.length))
        return setError('Selecione datas futuras, sem repetir a mesma data.');
    }

    setBusy(true); setError('');

    const values: ProfileDraft = { name, description, category, city_id: city.id, phone: normalized, photos,
      product_descriptions: kind === 'vendor' ? photos.map((_, index) => productDescriptions[index] ?? '') : undefined,
      hero_photos: heroPhotos,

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

  const identityComplete = name.trim().length >= 2 && ownerName.trim().length >= 2 &&
    (!instagram.trim() || !!normalizeInstagram(instagram));
  const detailsComplete = !!city && !!normalizePhone(phone) && vendorCategories.length > 0;
  const productsComplete = photos.length > 0;

  if (String(kind) === 'vendor') return <>
    <Pressable accessibilityRole="button" accessibilityLabel="Adicionar ou editar imagens da capa" onPress={() => setProfileSection('hero')} style={marketProfileStyles.hero}>
      {heroPhotos.length ? <Image source={{ uri: photoUri(heroPhotos[0]) }} resizeMode="cover" style={marketProfileStyles.heroImage} /> : <View style={marketProfileStyles.heroPlaceholder}><Icon name="image-multiple-outline" size={56} /><Text style={ui.body}>Toque para adicionar sua capa</Text></View>}
      <View style={{ position: 'absolute', bottom: 44, alignSelf: 'center', backgroundColor: heroPhotos.length ? color.white : color.danger, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', gap: 8 }}>
        <Icon name={heroPhotos.length ? 'check-circle-outline' : 'camera-plus-outline'} tint={heroPhotos.length ? color.green : color.white} /><Text style={[ui.label, { color: heroPhotos.length ? color.ink : color.white }]}>{heroPhotos.length ? 'Toque para editar fotos da capa' : 'Adicionar fotos da capa'}</Text>
      </View>
    </Pressable>
    <View style={marketProfileStyles.sheet}>
      <Text style={ui.body}>Use o botão de cada seção para preencher ou editar.</Text>
      <Text style={ui.small}>Vermelho: falta preencher. Branco com ✓: seção preenchida.</Text>
      <Button variant="secondary" incomplete={!identityComplete} icon={identityComplete ? 'check-circle-outline' : 'pencil-outline'} onPress={() => setProfileSection('identity')}>Editar nome, foto e Instagram</Button>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <Avatar name={name} photo={avatar} size={64} /><View style={{ flex: 1 }}><Text style={ui.heading}>{name || 'Nome de exposição'}</Text><Text style={ui.body}>{instagram ? '@' + instagram : 'Instagram não informado'}</Text></View>
      </View>
      <View style={{ gap: 8, marginTop: 12, paddingTop: 18, borderTopWidth: 1, borderTopColor: color.border }}>
        <Text style={ui.sectionTitle}>Informações do expositor</Text>
        <Button variant="secondary" incomplete={!detailsComplete} icon={detailsComplete ? 'check-circle-outline' : 'pencil-outline'} onPress={() => setProfileSection('details')}>Editar informações</Button>
        <Text style={ui.small}>WhatsApp, cidade, descrição e categorias</Text>
      </View>
      <View style={{ gap: 8, paddingVertical: 10 }}>
        <Text style={ui.body}>{city ? `${city.name} · ${city.state}` : 'Adicionar cidade'} · {phone || 'Adicionar WhatsApp'}</Text>
        <CategoryTags values={vendorCategories} /><Text style={ui.body}>{description || 'Conte sobre seu negócio'}</Text>
      </View>
      <Button variant="secondary" incomplete={!productsComplete} icon={productsComplete ? 'check-circle-outline' : 'pencil-outline'} onPress={() => setProfileSection('products')}>Editar produtos e fotos</Button>
      {!!photos.length && <ProductCarousel profile={{ photos, product_descriptions: productDescriptions } as Profile} />}
      <FormActions label="Publicar" busy={busy || photoBusy || avatarBusy} error={error} onSave={() => void save()} onCancel={cancel} />
    </View>
    {profileSection && <Sheet title={{ hero: 'Imagens da capa', identity: 'Perfil do expositor', details: 'Informações do expositor', products: 'Produtos', schedule: 'Agenda' }[profileSection]} onClose={() => setProfileSection(undefined)}>
      {profileSection === 'hero' && <PhotoField profile maxPhotos={10} photos={heroPhotos} onChange={setHeroPhotos} onWorking={setPhotoBusy} title="Fotos da capa" hint="Escolha até 10 imagens para o topo do perfil." />}
      {profileSection === 'identity' && <>
        <Avatar name={name} photo={avatar} size={80} /><Button busy={avatarBusy} onPress={() => void pickAvatar()}>Escolher foto de perfil</Button>
        <Field label="Nome de exposição" value={name} onChangeText={setName} /><Field label="Instagram" value={instagram} onChangeText={setInstagram} />
        <Field label="Nome do responsável" value={ownerName} onChangeText={setOwnerName} />
      </>}
      {profileSection === 'details' && <>
        <PhoneField business value={phone} onChange={setPhone} /><CityField city={city} onChange={setCity} />
        <Field label="Sobre o negócio" multiline value={description} onChangeText={setDescription} maxLength={1500} />
        <View style={circuit.row}>{categoryKeys.map(key => <Chip key={key} label={categories[key]} selected={vendorCategories.includes(key)} onPress={() => setVendorCategories(current => current.includes(key) ? current.filter(value => value !== key) : [...current, key])} />)}</View>
      </>}
      {profileSection === 'products' && <>
        <PhotoField profile maxPhotos={100} photos={photos} onChange={next => { setProductDescriptions(next.map(photo => productDescriptions[photos.indexOf(photo)] ?? '')); setPhotos(next); }} onWorking={setPhotoBusy} />
        {photos.map((photo,index) => <View key={photo} style={{ gap: 8 }}><Image source={{ uri: photoUri(photo) }} style={{ width: '100%', aspectRatio: 1.8, borderRadius: 12 }} /><Field label="Descrição deste produto" multiline value={productDescriptions[index] ?? ''} onChangeText={value => setProductDescriptions(current => photos.map((_,at) => at === index ? value : current[at] ?? ''))} /></View>)}
      </>}
      <Button disabled={photoBusy || avatarBusy} onPress={() => setProfileSection(undefined)}>Concluir</Button>
    </Sheet>}
  </>;

  if (String(kind) === 'market') {
    const identityReady = name.trim().length >= 2;
    const informationReady = detailsComplete && address.trim().length >= 2;
    const scheduleReady = validTime(starts) && validTime(ends) && starts < ends && (dateMode === 'weekly'
      ? !!firstDay && firstDay >= today() && (!lastDay || lastDay >= firstDay) && weekdays.length > 0
      : customDays.length > 0 && customDays.every(day => !!day && day >= today()) && new Set(customDays).size === customDays.length);
    return <>
      <Pressable accessibilityRole="button" accessibilityLabel="Adicionar ou editar imagens da capa da feira" onPress={() => setProfileSection('hero')} style={marketProfileStyles.hero}>
        {heroPhotos.length ? <Image source={{ uri: photoUri(heroPhotos[0]) }} resizeMode="cover" style={marketProfileStyles.heroImage} /> :
          <View style={marketProfileStyles.heroPlaceholder}><Icon name="image-multiple-outline" size={56} /><Text style={ui.body}>Sua feira começa aqui</Text></View>}
        <View style={{ position: 'absolute', bottom: 44, alignSelf: 'center', backgroundColor: heroPhotos.length ? color.white : color.danger,
          borderRadius: 24, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', gap: 8 }}>
          <Icon name={heroPhotos.length ? 'check-circle-outline' : 'camera-plus-outline'} tint={heroPhotos.length ? color.green : color.white} />
          <Text style={[ui.label, { color: heroPhotos.length ? color.ink : color.white }]}>{heroPhotos.length ? 'Toque para editar fotos da capa' : 'Adicionar fotos da capa'}</Text>
        </View>
      </Pressable>
      <View style={marketProfileStyles.sheet}>
        <Text style={ui.body}>Use o botão de cada seção para preencher ou editar.</Text>
        <Text style={ui.small}>Vermelho: falta preencher. Branco com ✓: seção preenchida.</Text>
        <Button variant="secondary" incomplete={!identityReady} icon={identityReady ? 'check-circle-outline' : 'pencil-outline'} onPress={() => setProfileSection('identity')}>Editar nome e foto da feira</Button>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}><Avatar name={name} photo={avatar} size={64} /><Text style={[ui.heading, { flex: 1 }]}>{name || 'Nome da feira'}</Text></View>
        <SectionHeading>Informações da feira</SectionHeading>
        <Button variant="secondary" incomplete={!informationReady} icon={informationReady ? 'check-circle-outline' : 'pencil-outline'} onPress={() => setProfileSection('details')}>Editar informações e localização</Button>
        <Text style={ui.body}>{city ? `${city.name} · ${city.state}` : 'Cidade não informada'}</Text>
        <Text style={ui.body}>{address || 'Endereço não informado'}</Text>
        <CategoryTags values={vendorCategories} />
        <Text style={ui.body}>{description || 'Conte sobre sua feira'}</Text>
        {!!point && <MapPicker key={`${point.lat}/${point.lng}`} city={city} point={point} />}
        <Button variant="secondary" incomplete={!photos.length} icon={photos.length ? 'check-circle-outline' : 'pencil-outline'} onPress={() => setProfileSection('products')}>Editar galeria da feira</Button>
        {!!photos.length && <PhotoStrip photos={photos} />}
        {!initial && <>
          <SectionHeading>Datas e horários</SectionHeading>
          <Button variant="secondary" incomplete={!scheduleReady} icon={scheduleReady ? 'check-circle-outline' : 'calendar-outline'} onPress={() => setProfileSection('schedule')}>Configurar agenda da feira</Button>
          <Text style={ui.body}>{dateMode === 'weekly' ? 'Agenda semanal' : 'Datas personalizadas'} · {starts}–{ends}</Text>
        </>}
        <FormActions label="Publicar" busy={busy || photoBusy || avatarBusy} error={error} onSave={() => void save()} onCancel={cancel} />
        {!!initial && <Button variant="danger" onPress={() => setConfirmDelete(true)}>Excluir esta feira</Button>}
      </View>
      {profileSection && <Sheet title={{ hero: 'Imagens da capa', identity: 'Perfil da feira', details: 'Informações e localização', products: 'Galeria da feira', schedule: 'Agenda da feira' }[profileSection]} onClose={() => setProfileSection(undefined)}>
        {profileSection === 'hero' && <PhotoField profile maxPhotos={10} photos={heroPhotos} onChange={setHeroPhotos} onWorking={setPhotoBusy} title="Fotos da capa" hint="Escolha até 10 fotos para o topo da feira." />}
        {profileSection === 'identity' && <>
          <Avatar name={name} photo={avatar} size={80} /><Button busy={avatarBusy} onPress={() => void pickAvatar()}>Escolher foto de perfil</Button>
          <Field label="Nome da feira" value={name} onChangeText={setName} maxLength={80} />
        </>}
        {profileSection === 'details' && <>
          <PhoneField business value={phone} onChange={setPhone} />
          <CityField city={city} onChange={value => { ++locationRevision.current; setLocationBusy(false); setCity(value); setPoint(null); setLookupPoint(undefined); setShowMap(true); }} />
          <Field label="Sobre a feira" multiline value={description} onChangeText={setDescription} maxLength={1500} />
          <SectionHeading>Categorias</SectionHeading>
          <View style={circuit.row}>{categoryKeys.map(key => <Chip key={key} icon={categoryIcons[key]} label={categories[key]} selected={vendorCategories.includes(key)} onPress={() => setVendorCategories(current => current.includes(key) ? current.filter(value => value !== key) : [...current,key])} />)}</View>
          <SectionHeading>Endereço</SectionHeading>
          <Field label="Endereço da feira" value={address} maxLength={160} onChangeText={value => { ++locationRevision.current; setLocationBusy(false); setAddress(value); setAddressSearch(value); }} />
          <Button variant="secondary" icon="crosshairs-gps" busy={locationBusy} onPress={() => void locateMarket()}>Usar meu endereço atual</Button>
          <ErrorText>{locationError}</ErrorText>
          {(city || point) && <MapPicker key={(city?.id ?? 'gps') + '/' + mapVersion} city={city} point={point} onChange={value => { ++locationRevision.current; setLocationBusy(false); setPoint(value); setLookupPoint(value); setLocationError(''); }} />}
        </>}
        {profileSection === 'products' && <PhotoField profile maxPhotos={10} photos={photos} onChange={setPhotos} onWorking={setPhotoBusy} title="Galeria da feira" hint="Adicione até 10 fotos da feira." />}
        {profileSection === 'schedule' && <>
          <View style={circuit.row}><Chip label="Agenda semanal" selected={dateMode === 'weekly'} onPress={() => setDateMode('weekly')} /><Chip label="Datas personalizadas" selected={dateMode === 'custom'} onPress={() => setDateMode('custom')} /></View>
          {dateMode === 'weekly' ? <>
            <DateField label="Primeira data" min={today()} value={firstDay} onChange={setFirstDay} /><DateField label="Última data (opcional)" min={firstDay || today()} value={lastDay} onChange={setLastDay} />
            {!!lastDay && <Button variant="secondary" onPress={() => setLastDay('')}>Sem data de término</Button>}
            {!lastDay && <Text style={ui.small}>Sem data de término. As datas dos próximos 12 meses serão geradas.</Text>}
            <View style={circuit.row}>{['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'].map((label,day) => <Chip key={day} label={label} selected={weekdays.includes(day)} onPress={() => setWeekdays(current => current.includes(day) ? current.filter(value => value !== day) : [...current,day])} />)}</View>
          </> : <>
            {customDays.map((day,index) => <View key={index} style={{ gap: 8 }}><DateField label={`Data ${index+1}`} min={today()} value={day} onChange={value => setCustomDays(current => current.map((item,at) => at === index ? value : item))} />{customDays.length > 1 && <Button variant="danger" onPress={() => setCustomDays(current => current.filter((_,at) => at !== index))}>Remover data</Button>}</View>)}
            <Button variant="secondary" disabled={customDays.length >= 60} onPress={() => setCustomDays(current => [...current,''])}>Adicionar data</Button>
          </>}
          <Field label="Início (HH:MM)" value={starts} onChangeText={setStarts} maxLength={5} /><Field label="Fim (HH:MM)" value={ends} onChangeText={setEnds} maxLength={5} />
        </>}
        <Button disabled={photoBusy || avatarBusy} onPress={() => setProfileSection(undefined)}>Concluir</Button>
      </Sheet>}
      {confirmDelete && initial && <Sheet title="Excluir esta feira?" onClose={() => setConfirmDelete(false)}><Text style={ui.body}>{initial.name} e seus dados serão excluídos permanentemente.</Text><ErrorText>{deleteError}</ErrorText><Button variant="danger" busy={busy} onPress={() => void deleteStore()}>Confirmar exclusão da feira</Button></Sheet>}
    </>;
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

    <PhotoField profile showPreviews={kind !== 'vendor'} maxPhotos={kind === 'vendor' ? 100 : 10} photos={photos} onChange={next => {
      setProductDescriptions(next.map(photo => productDescriptions[photos.indexOf(photo)] ?? ''));
      setPhotos(next);
    }} onWorking={setPhotoBusy} disabled={busy || avatarBusy}

      title={kind === 'vendor' ? 'Fotos dos produtos' : undefined}

      hint={kind === 'vendor' ? 'Adicione até 100 fotos dos produtos do seu negócio.' : undefined} />
    {kind === 'vendor' && photos.map((photo, index) => <View key={photo} style={{ gap: 8 }}>
      <Image source={{ uri: photoUri(photo) }} resizeMode="cover" style={{ width: '100%', aspectRatio: 1.8, borderRadius: 14 }} />
      <Field label={`Descrição do produto ${index + 1}`} multiline maxLength={2000} value={productDescriptions[index] ?? ''}
        onChangeText={value => setProductDescriptions(current => photos.map((_, at) => at === index ? value : current[at] ?? ''))} />
    </View>)}

    {kind === 'market' && !initial && <>
      <SectionHeading>Datas e horários da feira</SectionHeading>
      <View style={circuit.row}>
        <Chip label="Agenda semanal" icon="calendar-sync" selected={dateMode === 'weekly'} onPress={() => setDateMode('weekly')} />
        <Chip label="Datas personalizadas" icon="calendar-plus" selected={dateMode === 'custom'} onPress={() => setDateMode('custom')} />
      </View>
      {dateMode === 'weekly' ? <>
        <DateField label="Primeira data" min={today()} value={firstDay} onChange={setFirstDay} />
        <DateField label="Última data (opcional)" min={firstDay || today()} value={lastDay} onChange={setLastDay} />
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

    if (!cancelDate && (!from || !validTime(start) || !validTime(end) || start >= end || (repeating && (!days.length || (until && until < from))))) {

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

      <DateField label="Última data (opcional)" min={from && from > today() ? from : today()} value={until} onChange={setUntil} />
      {!!until && <Button variant="secondary" onPress={() => setUntil('')}>Sem data de término</Button>}
      {!until && <Text style={ui.small}>Sem data de término. As datas dos próximos 12 meses serão geradas.</Text>}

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

  const { width: screenWidth } = useWindowDimensions();
  const [expanded, setExpanded] = useState(false);
  const [eventStatus,setEventStatus] = useState<'open'|'canceled'|undefined>('open');
  const [selectedDay, setSelectedDay] = useState<string>();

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
  const eventDays = [...new Set((result.value?.events ?? []).map(item => item.day))].slice(0, 14);
  const visibleEvents = calendarOnly && selectedDay ? result.value?.events.filter(item => item.day === selectedDay) : result.value?.events;
  const calendarMonth = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });


  return <>

    {calendarOnly ? <Text style={ui.heading}>Meu calendário</Text> : <Panel>
      <View style={brandStyles.exploreBrandRow}>
        <View style={{ flex: 1, minWidth: 0, gap: 10 }}>
          <Text accessibilityRole="header" style={ui.heading}>Olá 👋</Text>
          <Text style={ui.body}>{vendor ? 'Acompanhe seus negócios, próximos eventos e feiras perto de você.' :
            'Acompanhe suas feiras, agenda e oportunidades para expositores.'}</Text>
        </View>
        <Image source={require('../assets/comabem-artwork.png')} resizeMode="contain" accessibilityLabel="ComaBem"
          style={{ width: screenWidth < 600 ? 76 : 136, height: screenWidth < 600 ? 110 : 154, flexShrink: 0 }} />
      </View>
    </Panel>}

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
    {calendarOnly && eventDays.length > 0 && <>
      <Text style={dashboardStyles.month}>{calendarMonth.format(new Date((selectedDay ?? eventDays[0]) + 'T00:00:00Z'))}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={dashboardStyles.dayStrip}>
        <Chip label="Todos" selected={!selectedDay} onPress={() => setSelectedDay(undefined)} />
        {eventDays.map(day => {
          const value = new Date(day + 'T00:00:00Z');
          const week = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', timeZone: 'UTC' }).format(value).replace('.', '');
          return <Chip key={day} label={week + ' · ' + value.getUTCDate()} selected={selectedDay === day} onPress={() => setSelectedDay(day)} />;
        })}
      </ScrollView>
    </>}
    <SectionHeading>{calendarOnly ? 'Eventos' : 'Próximos eventos'}</SectionHeading>

    {((calendarOnly || (!vendor && expanded)) ? visibleEvents : visibleEvents?.slice(0,3))?.map(event =>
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

    {visibleEvents?.length === 0 && <Text style={ui.body}>Nenhum evento confirmado.</Text>}

    {!calendarOnly && (result.value?.events.length ?? 0)>3 && <Button variant="secondary" onPress={vendor ? calendar : () => setExpanded(value=>!value)}>

      {vendor ? 'Ver meu calendário' : expanded ? 'Ver menos' : 'Ver todos'}

    </Button>}

    {vendor && !calendarOnly && nearby}
  </>;

}

const dashboardStyles = StyleSheet.create({
  month: { color: color.ink, fontSize: 18, lineHeight: 24, fontWeight: '800', textTransform: 'capitalize' },
  dayStrip: { gap: 8, paddingVertical: 2 },
  event: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18,
    backgroundColor: color.white, borderWidth: 1, borderColor: color.border, shadowColor: color.ink,
    shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.05, shadowRadius: 10, elevation: 1 },
  eventIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: color.light, alignItems: 'center', justifyContent: 'center' },
  eventContent: { flex: 1, minWidth: 0, gap: 3 },
  eventTitle: { color: color.ink, fontSize: 16, lineHeight: 21, fontWeight: '800' },
  eventChevron: { width: 30, height: 30, borderRadius: 15, backgroundColor: color.surface, alignItems: 'center', justifyContent: 'center' },
});

