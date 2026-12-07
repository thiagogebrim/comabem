import { displayDate, displayDistance, getLanguage, locale, marketRadii, t, useLanguage } from './circuito-language';
import { readDevicePoint } from './circuito-location';
import { findAddress, reverseAddress } from './circuito-geocoding';
import { bentoRows } from './bento-grid';
import { lineupTiles, rankLineupVendors } from './circuito-lineup';
import { MarketCardPhotos } from './market-card-photos';
import { useCoverWindow, useMarketCovers } from './discovery-covers';
import { useDefaultCity } from './circuito-preferences';
import { FoodSubcategoryFields, VendorSubcategoryFields, VendorSubcategoryTags } from './vendor-subcategories';
import { dfRegion, federalDistrictCityId } from './df-regions';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { ActivityIndicator, BackHandler, Image, Keyboard, Platform, Pressable, ScrollView, Share, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { api, categories, errorMessage, type Category, type DateRosterListing, type Kind, type Market, type MarketDate, type Profile,

  type OpeningCategory, type ProfileDraft, type Vendor, type VendorAppearance, type VendorSubcategories, type VisitFilters } from './circuito-api';

import { CardList, categoryIcons, categoryKeys, CategoryTags, CityField, dateAndTime, EntityCard, feeLabel, FormActions, NetworkState, openUrl, Panel, PhoneField, PhotoStrip, ProfileSummary,

  RatingSummary, styles as circuit, time, today, usePagedResource, useResource, validTime, type RenderPage } from './circuito-ui';

import { addDays, DateField } from './calendar';

import { MapPicker } from './map';

import { cityCountry, cityLabel, displayCircuitoPhone, instagramUrl, normalizeInstagram, normalizeCircuitoPhone, photoUri, type City, type Point, mapsUrl } from './model';

import { chooseAvatar, PhotoField } from './photos';
import { ProfileAlbum, ProfilePhotoGrid } from './profile-photos';
import { PublicationStatus } from './circuito-moderation';

import { OrganizerApprovals, PendingApprovalTag, StatusTag, loadOrganizerPending } from './circuito-participation';

import { Avatar, Button, Chip, color, Empty, ErrorText, Field, Icon, IconButton, layout, PickerField, SectionHeading, Sheet, styles as ui, useCompactLayout } from './ui';

type OpenEntity = (kind: Kind, id: string) => void;

const marketPoint = (market: Market): Point | null => market.lat != null && market.lng != null

  ? { lat: market.lat, lng: market.lng } : market.pin_lat != null && market.pin_lng != null

    ? { lat: market.pin_lat, lng: market.pin_lng } : null;

function upcomingLineupLabel(date: MarketDate) {
  const opening = new Date(`${date.day}T${date.starts.slice(0, 5)}:00`);
  const weekday = new Intl.DateTimeFormat(locale(), { weekday: 'long' }).format(opening);
  if (getLanguage() === 'en') {
    const starts = new Intl.DateTimeFormat(locale(), { hour: 'numeric', minute: '2-digit' }).format(opening);
    return t('Próxima data: {0}, a partir das {1}', weekday, starts);
  }
  const [hour, minute] = date.starts.split(':');
  const clock = `${Number(hour)}h${minute && minute !== '00' ? minute : ''}`;
  const feminine = weekday === 'quarta-feira' || weekday === 'quinta-feira' || weekday === 'sexta-feira' || weekday === 'segunda-feira' || weekday === 'terça-feira';
  return `${feminine ? 'Nesta próxima' : 'Neste próximo'} ${weekday}, a partir das ${clock}`;
}

function profileShareLink(kind: Kind, id: string) {
  const origin = Platform.OS === 'web' && typeof window !== 'undefined'
    ? window.location.origin : 'https://comabem-3dm.pages.dev';
  return `${origin}/?profile=${kind}&id=${encodeURIComponent(id)}`;
}

export function Explore({ open, filters, change, chooseCity, locate, locating, locationError, revision }: {

  open: OpenEntity; filters: VisitFilters; change: (update: (current: VisitFilters) => VisitFilters) => void;

  chooseCity: (city?: City, regionId?: number) => void; locate: () => Promise<void>; locating: boolean; locationError: string; revision: number;

}) {

  const [view, setView] = useState<'list' | 'map'>('list');
  const { width: screenWidth } = useWindowDimensions();

  const [filtering, setFiltering] = useState(false);
  const [selectedMarketId, setSelectedMarketId] = useState<string>();
  const [coverWindow, setCoverWindow] = useState<{ key: string; ids: string }>();

  const key = JSON.stringify(filters) + '/' + revision;
  const updateCoverWindow = useCallback((ids: string) => setCoverWindow({ key, ids }), [key]);

  const load = useCallback(async (offset: number, signal: AbortSignal) => {
    const items = await api.markets(filters, offset, signal);
    return { items, more: items.length === 30 };
  }, [filters]);
  const result = usePagedResource(load, revision);
  const markets = result.items ?? [];
  const selectedMap = markets.find(market => market.id === selectedMarketId);
  const coverIds = view === 'map' ? (selectedMap?.cover_deferred ? selectedMap.id : '')
    : result.items && coverWindow?.key === key ? coverWindow.ids : '';
  const { covers, error: coverError, retry: retryCovers } = useMarketCovers(coverIds, revision);

  const centerCity = filters.city ?? markets[0]?.city;
  const inDf = filters.city?.id === federalDistrictCityId && !filters.point;
  const region = inDf ? dfRegion(filters.regionId) : undefined;
  const centerPoint = filters.point ?? region?.point ?? null;

  const markers = useMemo(() => (result.items ?? []).flatMap(market => market.pin_lat != null && market.pin_lng != null ? [{
    id: market.id, name: market.name, point: { lat: market.pin_lat, lng: market.pin_lng }, onPress: () => setSelectedMarketId(market.id),
  }] : []), [result.items]);

  const locationControls = <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0 }}><CityField city={filters.city} optional onChange={chooseCity}
          regionId={region?.id} onChooseDf={chooseCity} /></View>
        {locating ? <ActivityIndicator accessibilityLabel={t('Obtendo localização')} color={color.green} /> :
          <IconButton name="crosshairs-gps" label={t('Usar minha localização')} onPress={() => void locate()} />}
      </View>;

  return <>

    <Panel>

      <View style={brandStyles.exploreBrandRow}>
      <View style={[brandStyles.hero, { flex: 1, minWidth: 0 }]}>
        <View style={brandStyles.eyebrow}><Icon name="map-marker-radius-outline" size={16} tint={color.green} /><Text style={brandStyles.eyebrowText}>{t('DESCUBRA PERTO DE VOCÊ')}</Text></View>
        <Text style={ui.body}>{t('Encontre feiras, sabores e experiências na sua região.')}</Text>
      </View>
      <Image source={require('../assets/comabem-artwork.png')} resizeMode="contain" accessibilityLabel="ComaBem"
        style={{ width: screenWidth < 600 ? 76 : 136, height: screenWidth < 600 ? 110 : 154, flexShrink: 0 }} />
      </View>

      {locationControls}

      {filters.point && <Text accessibilityLiveRegion="polite" style={ui.small}>{t('Usando sua localização atual.')}</Text>}

      <ErrorText>{locationError}</ErrorText>

    </Panel>

    <View style={circuit.row}>

      <Chip label={t('Lista')} icon="format-list-bulleted" selected={view === 'list'} onPress={() => setView('list')} />

      <Chip label={t('Mapa')} icon="map-outline" selected={view === 'map'} onPress={() => setView('map')} />

    </View>

    <ExploreFilters filters={filters} change={change} showDistance={!inDf || !!region}
      expanded={filtering} toggle={() => setFiltering(value => !value)} />

    <NetworkState {...result} retry={result.reload} />

    {!result.loading && !result.error && markets.length === 0 && <Empty title={t('Nenhuma feira encontrada')}

      body={t(filters.point && !filters.city
        ? 'Nenhuma feira perto da sua localização. Você pode escolher uma cidade manualmente.'
        : inDf ? 'Escolha outra região, data ou categoria.' : 'Escolha outra cidade, data ou categoria.')} />}

    {view === 'map' && (centerCity || filters.point) && <MapPicker
      key={key + '/' + markers.map(marker => marker.id).join(',')} city={centerCity} point={centerPoint} markers={markers} />}

    <NetworkState loading={false} error={coverError} retry={retryCovers} />

    {view === 'map' && selectedMap && <EntityCard item={{ ...selectedMap, cover: covers.get(selectedMap.id) ?? selectedMap.cover }}
      subtitle={selectedMap.next_day ? dateAndTime(selectedMap.next_day, selectedMap.starts ?? '', selectedMap.ends ?? '') : undefined}
      onPress={() => open('market', selectedMap.id)} />}

    {view === 'map' && markets.length > 0 && markers.length === 0 && <Text style={ui.body}>{t('As feiras encontradas ainda não têm pontos no mapa.')}</Text>}

    {view === 'list' && markets.length > 0 && <DiscoveryMarketList key={key} markets={markets} covers={covers}
      revision={revision} open={open} onCoverWindowChange={updateCoverWindow} />}

    {result.more && <Button variant="secondary" busy={result.moreBusy} onPress={result.loadMore}>{t('Ver mais feiras')}</Button>}

    <ErrorText>{result.moreError}</ErrorText>

  </>;

}

const brandStyles = StyleSheet.create({
  exploreBrandRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  hero: { gap: 6, paddingVertical: 6 },
  eyebrow: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: color.light,
    borderRadius: 14, paddingHorizontal: 9, paddingVertical: 5 },
  eyebrowText: { color: color.green, fontSize: 11, fontWeight: '800', letterSpacing: 0.7 },
  categoryShortcut: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 16,
    backgroundColor: '#FFF0CC', borderWidth: 1, borderColor: '#F6DFA4' },
  categoryShortcutIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: color.white, alignItems: 'center', justifyContent: 'center' },
  shortcutTitle: { color: color.ink, fontSize: 16, lineHeight: 21, fontWeight: '800' },
  discoveryCard: { borderRadius: 22, backgroundColor: color.white,
    borderWidth: 1, borderColor: color.border, shadowColor: color.ink,
    shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  discoveryContent: { gap: 8, padding: 12 },
  discoveryRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',
    columnGap: 12, rowGap: 4 },
  discoveryTitle: { color: color.ink, fontSize: 18, lineHeight: 23, fontWeight: '800', flexShrink: 1 },
  discoveryMetadata: { color: color.green, fontSize: 13, lineHeight: 18, fontWeight: '700', flexShrink: 1 },
});

function DiscoveryMarketList({ markets, covers, revision, open, onCoverWindowChange }: {
  markets: Market[]; covers: ReadonlyMap<string, string | null>; revision: number;
  open: OpenEntity; onCoverWindowChange: (ids: string) => void;
}) {
  const { setListTop, setFrame } = useCoverWindow(onCoverWindowChange);
  return <View style={circuit.cardList} onLayout={event => setListTop(event.nativeEvent.layout.y)}>
    {markets.map(market => <DiscoveryMarketCard key={market.id} market={market} cover={covers.get(market.id)} revision={revision}
      setFrame={setFrame} open={open} />)}
  </View>;
}

const DiscoveryMarketCard = memo(function DiscoveryMarketCard({ market, cover, open, setFrame, revision }: {
  market: Market; cover?: string | null; open: OpenEntity;
  setFrame: (id: string, frame: { y: number; height: number }) => void; revision: number;
}) {
  useLanguage();
  const dateText = market.next_day ? dateAndTime(market.next_day, market.starts ?? '', market.ends ?? '') : '';
  const distanceText = market.distance != null ? displayDistance(market.distance) : '';
  const locationText = [market.city.name, distanceText].filter(Boolean).join(' · ');
  const onPress = () => open('market', market.id);
  return <View style={brandStyles.discoveryCard}
    onLayout={market.cover_deferred ? event => setFrame(market.id, event.nativeEvent.layout) : undefined}>
    <MarketCardPhotos market={market} loadedCover={cover} onOpen={onPress} revision={revision} />
    <Pressable accessibilityRole="button" onPress={onPress}
      style={({ pressed }) => [brandStyles.discoveryContent, pressed && ui.pressed]}>
      <View style={brandStyles.discoveryRow}>
        <Text style={brandStyles.discoveryTitle}>{market.name}</Text>
        <RatingSummary value={market.rating} compact />
      </View>
      <View style={brandStyles.discoveryRow}>
        {!!dateText && <Text style={brandStyles.discoveryMetadata}>{dateText}</Text>}
        <Text style={brandStyles.discoveryMetadata}>{locationText}</Text>
      </View>
      <CategoryTags values={market.categories ?? [market.category]} summarize />
    </Pressable>
  </View>;
});

function ExploreFilters({ filters, change, showDistance, expanded, toggle }: {
  filters: VisitFilters; change: (update: (current: VisitFilters) => VisitFilters) => void;
  showDistance: boolean; expanded: boolean; toggle: () => void;
}) {
  const selected = filters.categories ?? [];
  const categorySummary = selected.length
    ? selected.slice(0, 2).map(category => t(categories[category])).join(', ') +
      (selected.length > 2 ? ' +' + (selected.length - 2) : '')
    : t('Todas as categorias');
  const summary = [categorySummary, filters.day && displayDate(filters.day),
    showDistance && displayDistance(filters.radius, 0)].filter(Boolean).join(' · ');

  function toggleCategory(category: Category) {
    change(current => {
      const currentCategories = current.categories ?? [];
      const next = currentCategories.includes(category)
        ? currentCategories.filter(item => item !== category) : [...currentCategories, category];
      return { ...current, categories: next };
    });
  }

  return <>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={toggle}
      style={({ pressed }) => [brandStyles.categoryShortcut, pressed && ui.pressed]}>
      <View style={brandStyles.categoryShortcutIcon}>
        <Icon name="tune-variant" size={20} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={brandStyles.shortcutTitle}>{t(expanded ? 'Menos filtros' : 'Mais filtros')}</Text>
        <Text style={ui.small} numberOfLines={2}>{summary}</Text>
      </View>
      <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={20} />
    </Pressable>
    {expanded && <Panel>
      <Text accessibilityRole="header" style={ui.sectionTitle}>{t('Categorias')}</Text>
      <View style={circuit.row}>
        <Chip label={t('Todas as categorias')} icon="shape-outline" selected={!selected.length}
          onPress={() => change(current => current.categories?.length ? { ...current, categories: [] } : current)} />
        {categoryKeys.map(category => <Chip key={category} label={t(categories[category])} icon={categoryIcons[category]}
          selected={selected.includes(category)} onPress={() => toggleCategory(category)} />)}
      </View>
      <DateField label={t('Data da feira')} value={filters.day ?? ''} min={today(filters.city)} optional selectImmediately
        onChange={day => change(current => ({ ...current, day }))} />
      {showDistance && <>
        <Text style={ui.label}>{t('Distância máxima')}</Text>
        <View style={circuit.row}>{marketRadii().map(radius => <Chip key={radius} label={displayDistance(radius, 0)}
          selected={filters.radius === radius} onPress={() => change(current => current.radius === radius ? current : { ...current, radius })} />)}
        </View>
      </>}
    </Panel>}
  </>;
}

export function MyBusinesses({ revision, open, add }: { revision: number; open: (id: string) => void; add: () => void }) {
  const result = useResource(api.mine, revision);
  return <>
    <NetworkState {...result} retry={result.reload} />
    {result.value && <>
      {result.value.vendors.length === 0 && <Text style={ui.body}>{t('Cadastre um negócio para se inscrever nas feiras.')}</Text>}
      <CardList>
        {result.value.vendors.map(vendor => <EntityCard key={vendor.id} item={vendor} subtitle={vendor.published ? t('Disponível') :
          vendor.review_ticket ? t('Em análise') : vendor.review_rejected ? t('Ajustes necessários') : t('Rascunho')}
          onPress={() => open(vendor.id)} />)}
      </CardList>
      <Button icon="plus" onPress={add}>{t('Cadastrar expositor')}</Button>
    </>}
  </>;
}

export function MyMarkets({ revision, manage, add, fullWidthActions = false }: {
  revision: number; manage: (id: string, pendingDay?: string) => void; add: () => void; fullWidthActions?: boolean;
}) {
  const result = useResource(api.mine, revision);
  const applications = useResource(loadOrganizerPending, revision);
  const pendingByMarket = new Map(applications.value?.map(row => [row.market_id, row]));

  return <>
    <NetworkState {...result} retry={result.reload} />
    {result.value && <>
      {result.value.markets.length === 0 &&
        <Empty title={t('Nenhuma feira cadastrada')} body={t('Cadastre uma feira para publicar datas e receber expositores.')} />}
      <CardList>
        {result.value.markets.map(market => {
          const pending = pendingByMarket.get(market.id);
          return <Panel key={market.id}>
            <ProfileSummary item={market} />
            {pending && <Text style={ui.small}>{t('Aprovações de') + ' '}{displayDate(pending.day)}</Text>}
            <View style={fullWidthActions ? { gap: 8 } : circuit.row}>
              <Button variant="secondary" onPress={() => manage(market.id)}>{t('Gerenciar')}</Button>
              {pending && <Button onPress={() => manage(market.id, pending.day)}>
                {pending.count === 1 ? t('1 pendente') : pending.count + t(' pendentes')}
              </Button>}
            </View>
          </Panel>;
        })}
      </CardList>
      {result.value.markets.length > 0 && <NetworkState {...applications} retry={applications.reload} />}
      <Button icon="plus" onPress={add}>{t('Cadastrar feira')}</Button>
    </>}
  </>;
}

export type ManageMarket = (action: 'schedule' | 'date' | 'opening', market: Market, date?: MarketDate, specificDateOnly?: boolean, category?: OpeningCategory) => void;
export type RosterFilter = { status: DateRosterListing['status']; category?: OpeningCategory };
export type RosterSection = 'overview' | 'summary' | 'dates' | 'exhibitors';
type RosterDetails = { filter: RosterFilter; changeFilter: (filter: RosterFilter) => void };

function useMarketLineup(dateId: string | undefined, revision: number) {
  const load = useCallback((offset: number, signal: AbortSignal) => dateId ? api.marketLineup(dateId, offset, signal) :
    Promise.resolve({ items: [], more: false }), [dateId]);
  return usePagedResource(load, revision);
}

export function EntityDetail({ kind, id, signedIn, revision, login, open, edit, manage, showParticipations, showListing, showRoster, roster, initialDateId, initialTab, vendorMode = false, adminMode = false, changed, renderPage }: {

  initialDateId?: string; initialTab?: 'reviews';
  kind: Kind; id: string; signedIn: boolean; revision: number; login?: () => void; vendorMode?: boolean;

  open: OpenEntity; edit: (item: Profile) => void; manage: ManageMarket;

  showParticipations: (id: string, section: 'openings' | 'entries') => void;

  showRoster: (id: string, dateId?: string, filter?: RosterFilter) => void;
  roster?: { section: RosterSection; dateId?: string; day?: string; chooseDate: (dateId: string) => void;
    openSection: (section: RosterSection) => void; editMarket: () => void; details?: RosterDetails };
  changed: () => void;
  renderPage: RenderPage;

  showListing: (marketId: string, openingId: string, day: string) => void;

  adminMode?: boolean;

}) {

  const compact = useCompactLayout();
  const managing = !!roster;
  const load = useCallback((signal: AbortSignal) => {
    if (managing) return adminMode ? api.marketManagement(id, signal) : Promise.resolve(null);
    return kind === 'market' ? api.marketPage(id, signal) : api.vendorPage(id, signal);
  }, [id, kind, managing, adminMode]);

  const result = useResource<Market | Vendor | null>(load, revision);

  const [chosen, setChosen] = useState(initialDateId);

  const [showAllDates, setShowAllDates] = useState(false);
  const [marketTab, setMarketTab] = useState<'info' | 'about' | 'dates' | 'gallery' | 'reviews'>(initialTab ?? 'info');
  const [showAllAppearances, setShowAllAppearances] = useState(false);

  const [removing, setRemoving] = useState<{ date: string; vendor: string; category: OpeningCategory }>();

  const [removeBusy, setRemoveBusy] = useState(false);

  const [removeError, setRemoveError] = useState('');
  const [replacement, setReplacement] = useState<{ date: MarketDate; category: OpeningCategory }>();

  const [canceledAppearance, setCanceledAppearance] = useState('');
  const [uploadProducts, setUploadProducts] = useState(false);
  const [heroIndex, setHeroIndex] = useState<number>();

  async function removeVendor(all: boolean) {

    if (!removing || removeBusy) return;

    setRemoveBusy(true);

    setRemoveError('');

    try {

      await api.removeMarketVendor(removing.date, removing.vendor, all);
      const removedDate = !all && kind === 'market' && (result.value as Market | null)?.dates?.find(item => item.id === removing.date);
      if (removedDate) setReplacement({ date: removedDate, category: removing.category });

      setRemoving(undefined);

      changed();

    } catch (failure) { setRemoveError(errorMessage(failure)); }

    finally { setRemoveBusy(false); }

  }

  const profile = result.value;

  const market = kind === 'market' ? profile as Market | null | undefined : undefined;
  const dates = market?.dates ?? [];
  const dateId = roster ? roster.dateId : chosen;
  const date = dates.find(item => item.id === dateId || item.day === roster?.day) ??
    (roster ? dates.find(item => !item.canceled) : undefined) ?? dates[0];

  const lineupDate = market?.lineups_deferred && !date?.canceled ? date?.id : undefined;
  const lineupResult = useMarketLineup(lineupDate, revision);
  const lineup = rankLineupVendors(lineupDate ? lineupResult.items ?? [] : date?.lineup ?? []);
  const lineupReady = !lineupDate || (!lineupResult.loading && !lineupResult.error);
  const lineupNetwork = lineupDate && <NetworkState {...lineupResult} retry={lineupResult.reload} />;
  const moreVendors = lineupDate && lineupResult.more && <>
    <Button variant="secondary" busy={lineupResult.moreBusy} onPress={lineupResult.loadMore}>{t('Ver mais expositores')}</Button>
    <ErrorText>{lineupResult.moreError}</ErrorText>
  </>;

  if (roster && !adminMode) return renderPage(
    <Empty title={t('Gestão indisponível')} body={t('O organizador pode editar a feira e administrar seus expositores.')} />);
  if (!profile) return renderPage(<><NetworkState {...result} retry={result.reload} />

    {!result.loading && !result.error && <Empty title={t('Perfil indisponível')} body={t('Este cadastro não está disponível.')} />}</>);

  const firstDates = dates.slice(0, 4);

  const visibleDates = showAllDates ? dates : date && !firstDates.includes(date) ? [...firstDates.slice(0, 3), date] : firstDates;

  const vendor = kind === 'vendor' ? profile as Vendor : undefined;

  function lineupVendorActions(item: Profile, category: OpeningCategory) {

    return <>

      {market?.owned && date && !date.canceled && (removing?.vendor === item.id && removing.date === date.id ? <>

        <Text style={ui.body}>{t('De quais datas você quer remover') + ' '}{item.name}?</Text>

        <ErrorText>{removeError}</ErrorText>

        <Button variant="danger" disabled={removeBusy} onPress={() => void removeVendor(false)}>{t('Remover desta data')}</Button>

        <Button variant="danger" disabled={removeBusy} onPress={() => void removeVendor(true)}>{t('Remover de todas as próximas datas')}</Button>

        <Button variant="secondary" disabled={removeBusy} onPress={() => setRemoving(undefined)}>{t('Voltar')}</Button>

      </> : <Button variant="danger" disabled={removeBusy} onPress={() => {

        setRemoveError('');

        setRemoving({ date: date.id, vendor: item.id, category });

      }}>{t('Remover expositor')}</Button>)}

    </>;

  }

  const replacementPrompt = replacement && market && <Sheet title={t('Criar anúncio de substituição?')} onClose={() => setReplacement(undefined)}>
    <Text style={ui.body}>{t('Expositor removido de') + ' '}{dateAndTime(replacement.date.day, replacement.date.starts, replacement.date.ends)}.</Text>
    <Button onPress={() => {
      setReplacement(undefined);
      manage('opening', market, replacement.date, true, replacement.category);
    }}>{t('Criar anúncio para esta data')}</Button>
    <Button variant="secondary" onPress={() => setReplacement(undefined)}>{t('Agora não')}</Button>
  </Sheet>;

  if (roster) {
    if (!market?.owned) return renderPage(
      <Empty title={t('Gestão indisponível')} body={t('O organizador pode editar a feira e administrar seus expositores.')} />);
    if (roster.section === 'overview') return renderPage(<>
      <SectionHeading>{market.name}</SectionHeading>
      <Text style={ui.body}>{cityLabel(market.city)}</Text>
      <PublicationStatus profile={market} />
      <Button variant="secondary" icon="chart-box-outline" onPress={() => roster.openSection('summary')}>{t('Resumo')}</Button>
      <Panel>
        <SectionHeading>{t('Datas da feira')}</SectionHeading>
        {date && <Text style={ui.body}>{dateAndTime(date.day, date.starts, date.ends)}{date.canceled ? t(' · Cancelada') : ''}</Text>}
        <Button variant="secondary" icon="calendar-month-outline" onPress={() => roster.openSection('dates')}>{t('Ver datas')}</Button>
      </Panel>
      <Panel>
        <SectionHeading>{t('Expositores')}</SectionHeading>
        <Button icon="account-group-outline" onPress={() => roster.openSection('exhibitors')}>{t('Administrar expositores')}</Button>
      </Panel>
      <View style={circuit.row}>
        <Button variant="secondary" icon="pencil-outline" onPress={roster.editMarket}>{t('Editar feira')}</Button>
        <Button variant="secondary" icon="storefront-outline" onPress={() => open('market', market.id)}>{t('Ver perfil da feira')}</Button>
      </View>
    </>);
    if (roster.section === 'summary') return renderPage(
      <MarketSummary market={market} initialDateId={roster.dateId} revision={revision} />);
    if (roster.section === 'dates') return renderPage(<>
      <Text style={ui.label}>{market.name}</Text>
      <View style={circuit.row}>
        <Button variant="secondary" icon="calendar-sync" onPress={() => manage('schedule', market)}>{t('Configurar agenda semanal')}</Button>
        <Button icon="calendar-plus" onPress={() => manage('date', market)}>{t('Adicionar data')}</Button>
      </View>
      {date ? <Panel>
        <RosterDatePicker dates={dates} date={date} chooseDate={roster.chooseDate} />
        {date.canceled ? <StatusTag warning>{t('Data cancelada')}</StatusTag> :
          <Button variant="secondary" onPress={() => manage('date', market, date)}>{t('Editar data')}</Button>}
      </Panel> : <Text style={ui.body}>{t('Nenhuma data futura cadastrada.')}</Text>}
    </>);
    return renderPage(<>
      <Text style={ui.label}>{market.name}</Text>
      {date ? <>
        <RosterDatePicker dates={dates} date={date} chooseDate={roster.chooseDate} />
        {date.canceled && <StatusTag warning>{t('Data cancelada')}</StatusTag>}
        {!date.canceled && date.ended && <StatusTag>{t('Data encerrada')}</StatusTag>}
        <DateRoster date={date} city={market.city} revision={revision} details={roster.details}
          show={filter => showRoster(market.id, date.id, filter)}
          create={category => manage('opening', market, date, false, category)}
          openListing={openingId => showListing(market.id, openingId, date.day)}
          renderApprovals={category => date.canceled ? <Text style={ui.body}>{t('Nenhuma inscrição aguardando aprovação para esta data.')}</Text> :
            <OrganizerApprovals marketId={market.id} day={date.day} category={category} revision={revision} onChange={changed}
              openVendor={vendorId => open('vendor', vendorId)} openListing={openingId => showListing(market.id, openingId, date.day)} />}
          renderVendor={(item, listing) => <>
            <EntityCard item={item} onPress={() => open('vendor', item.id)} />
            {listing.status === 'confirmed' && lineupVendorActions(item, listing.category)}
          </>} />
      </> : <Empty icon="calendar-blank-outline" title={t('Nenhuma data cadastrada')}
        body={t('Adicione uma data para cadastrar vagas e receber expositores.')} />}
      {!date && <Button icon="calendar-plus" onPress={() => manage('date', market)}>{t('Adicionar data')}</Button>}
      {replacementPrompt}
    </>);
  }

  const profilePhotos = profile.photos ?? [];
  const coverPhotos = [...new Set(profile.hero_photos?.length ? profile.hero_photos :
    [profile.cover, ...(market ? profilePhotos : [])].filter((photo): photo is string => !!photo))];
  const profilePhotoSet = new Set(profilePhotos);
  const coverOnlyPhotos = coverPhotos.filter(photo => !profilePhotoSet.has(photo));
  const galleryPhotos = [...coverOnlyPhotos, ...profilePhotos];
  const galleryDescriptions = vendor && profile.product_descriptions?.length ? [
    ...coverOnlyPhotos.map(() => ''),
    ...profilePhotos.map((_, index) => profile.product_descriptions?.[index] ?? ''),
  ] : undefined;
  const gallery = profile.photos_deferred ? <ProfileAlbum kind={kind} id={id} album="gallery" revision={revision} /> : galleryPhotos.length
    ? <ProfilePhotoGrid photos={galleryPhotos} descriptions={galleryDescriptions} />
    : <Empty icon="image-multiple-outline" title={t('Nenhuma foto publicada')}
      body={market ? t('As fotos da feira aparecerão aqui.') : t('As fotos dos produtos aparecerão aqui.')} />;
  const profileHero = <View style={marketProfileStyles.hero} testID={kind === 'market' ? 'market-profile-cover' : 'vendor-profile-cover'}>
    {coverPhotos.length ? <ProfilePhotoGrid photos={coverPhotos} cover openPhoto={profile.photos_deferred ? setHeroIndex : undefined} /> :
      <View style={marketProfileStyles.heroPlaceholder}>
        <Icon name={categoryIcons[profile.category]} size={64} tint={color.green} />
        {market && <Text style={marketProfileStyles.heroPlaceholderText}>{t(categories[profile.category])}</Text>}
      </View>}
    <View style={[marketProfileStyles.heroShare, compact && marketProfileStyles.compactHeroShare]}>
      <IconButton name="share-variant-outline" label={t('Compartilhar')} onPress={() => void Share.share({
        title: profile.name,
        message: `${profile.name} — ${profile.city.name}, ${profile.city.state}\n${profileShareLink(kind, profile.id)}`,
      }).catch(() => undefined)} />
    </View>
    {heroIndex !== undefined && <ProfileAlbum kind={kind} id={id} album="hero" revision={revision}
      viewer={{ index: heroIndex, close: () => setHeroIndex(undefined) }} />}
  </View>;

  if (market) {
    const primaryActions = <View style={marketProfileStyles.quickActions}>
        {profile.owned ? <Button icon="pencil-outline" onPress={() => edit(profile)}>{t('Editar feira')}</Button> :
          signedIn && vendorMode && market.can_view_openings ? <Button icon="bullhorn-outline"
          onPress={() => showParticipations(market.id, 'openings')}>{t('Ver anúncios para expositores')}</Button>
          : <Button icon="directions" onPress={() => openUrl(mapsUrl({ cityId: market.city.id, address: market.address,
            point: marketPoint(market) }, [market.city]))}>{t('Como chegar')}</Button>}
        {profile.owned && adminMode && <Button variant="secondary" icon="account-group-outline"
          onPress={() => showRoster(market.id, date?.id)}>{t('Administrar expositores')}</Button>}
        {(profile.owned || (signedIn && vendorMode && market.can_view_openings)) && <Button variant="secondary" icon="directions"
          onPress={() => openUrl(mapsUrl({ cityId: market.city.id, address: market.address, point: marketPoint(market) }, [market.city]))}>{t('Como chegar')}</Button>}
      </View>;

    const about = <View style={marketProfileStyles.flatSection}>
      <View style={marketProfileStyles.dataRow}>
        <View style={marketProfileStyles.dataIcon}><Icon name="map-marker-outline" size={20} tint={color.green} /></View>
        <View style={marketProfileStyles.dataContent}>
          <Text style={marketProfileStyles.dataLabel}>{t('Endereço')}</Text>
          <Text style={ui.body}>{market.address}</Text>
          {marketPoint(market) && <View style={marketProfileStyles.locationMap}>
            <MapPicker key={`${marketPoint(market)?.lat}/${marketPoint(market)?.lng}`} city={market.city} point={marketPoint(market)} />
          </View>}
        </View>
      </View>
      <View style={marketProfileStyles.dataRow}>
        <View style={marketProfileStyles.dataIcon}><Icon name="text-box-outline" size={20} tint={color.green} /></View>
        <View style={marketProfileStyles.dataContent}>
          <Text style={marketProfileStyles.dataLabel}>{t('Sobre a feira')}</Text>
          <Text style={ui.body}>{profile.description || t('Esta feira ainda não adicionou uma descrição.')}</Text>
        </View>
      </View>
    </View>;

    const agenda = <>
      {market.owned && <View style={circuit.row}>
        <Button variant="secondary" icon="calendar-sync" onPress={() => manage('schedule', market)}>{t('Configurar agenda semanal')}</Button>
        <Button variant="secondary" icon="calendar-plus" onPress={() => manage('date', market)}>{t('Adicionar data')}</Button>
      </View>}
      <View style={circuit.row}>{visibleDates.map(item => <Chip key={item.id} selected={item.id === date?.id}
        label={dateAndTime(item.day, item.starts, item.ends) + (item.canceled ? t(' · Cancelada') : '')} onPress={() => setChosen(item.id)} />)}</View>
      {dates.length > 4 && <Button variant="secondary" onPress={() => setShowAllDates(value => !value)}>
        {showAllDates ? t('Ver menos datas') : t('Ver mais datas')}
      </Button>}
      {date ? <View style={marketProfileStyles.flatSection}>
        <View style={marketProfileStyles.dateHeading}>
          <View style={marketProfileStyles.dataIcon}><Icon name="calendar-blank-outline" size={20} tint={color.green} /></View>
          <Text style={ui.label}>{dateAndTime(date.day, date.starts, date.ends)}</Text>
        </View>
        {date.canceled && <StatusTag warning>{t('Data cancelada')}</StatusTag>}
        {!date.canceled && <>
          {lineupNetwork}
          {lineup.length ? <View style={marketProfileStyles.vendorGrid}>{lineup.map(item =>
            <View key={item.id} style={marketProfileStyles.vendorGridItem}>
              <VendorGridCard item={item} photo={item.photos?.[0] ?? item.cover} open={() => open('vendor', item.id)} />
            </View>)}</View> : lineupReady && <Text style={ui.body}>{t('Nenhum expositor confirmado para esta data.')}</Text>}
          {moreVendors}
        </>}
        {!date.canceled && market.owned &&
          <Button variant="secondary" onPress={() => manage('date', market, date)}>{t('Editar data')}</Button>
        }
      </View> : <Empty icon="calendar-blank-outline" title={t('Nenhuma data futura')} body={t('As próximas datas da feira aparecerão aqui.')} />}
    </>;

    const reviews = <Feedback profile={profile} kind="market" signedIn={signedIn} login={login} reload={result.reload} />;

    const tabs: { id: typeof marketTab; label: string }[] = [
      { id: 'info', label: t('Atrações') }, { id: 'about', label: t('Sobre') }, { id: 'dates', label: t('Expositores') },
      { id: 'gallery', label: t('Galeria') }, { id: 'reviews', label: t('Avaliações') },
    ];

    return renderPage(
      <View style={[marketProfileStyles.sheet, marketProfileStyles.detailSheet, compact && ui.compactSurface]}>
        <Text style={marketProfileStyles.categoryEyebrow}>{t(categories[profile.category]).toUpperCase()}</Text>
        <Text accessibilityRole="header" style={marketProfileStyles.marketName}>{profile.name}</Text>
        <PublicationStatus profile={profile} />
        <View style={marketProfileStyles.ratingPill}><Icon name="star" size={20} tint={color.orange} />
          <Text style={marketProfileStyles.ratingValue}>{profile.rating.average?.toLocaleString(locale(), { minimumFractionDigits: 1 }) ?? '—'}</Text>
          <Text style={ui.small}>({profile.rating.count} {profile.rating.count === 1 ? t('avaliação') : t('avaliações')})</Text>
        </View>
        <View style={marketProfileStyles.locationLine}><Icon name="map-marker-outline" size={17} tint={color.muted} />
          <Text style={ui.body}>{cityLabel(market.city)}</Text></View>
        {!!lineup.length && <View style={marketProfileStyles.lineupPreview}>
          <Text style={[ui.small, marketProfileStyles.lineupPreviewLabel]}>{t('Expositores confirmados')}</Text>
          <View style={marketProfileStyles.avatarStack}>{lineup.slice(0, 3).map((item, index) =>
            <View key={item.id} style={[marketProfileStyles.stackedAvatar, index > 0 && { marginLeft: -12 }]}>
              <Avatar name={item.name} photo={item.cover} size={42} />
            </View>)}</View>
        </View>}
        {primaryActions}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={marketProfileStyles.tabs}>
          {tabs.map(item => <Pressable key={item.id} accessibilityRole="tab" accessibilityState={{ selected: marketTab === item.id }}
            onPress={() => setMarketTab(item.id)} style={[marketProfileStyles.tab, marketTab === item.id && marketProfileStyles.tabActive]}>
            <Text style={[marketProfileStyles.tabText, marketTab === item.id && marketProfileStyles.tabTextActive]}>{item.label}</Text>
          </Pressable>)}
        </ScrollView>
        <View style={marketProfileStyles.tabContent}>
          {marketTab === 'info' && <>
            {date && <View style={marketProfileStyles.lineupDate}>
              <Icon name="calendar-month-outline" size={24} />
              <Text accessibilityRole="header" style={marketProfileStyles.lineupDateLabel}>{upcomingLineupLabel(date)}</Text>
            </View>}
            {lineupNetwork}
            {lineup.length
              ? <ConfirmedLineup lineup={lineup} hasMore={!!lineupDate && lineupResult.more}
                openVendor={vendorId => open('vendor', vendorId)} />
              : lineupReady && <Text style={ui.body}>{t('Nenhum expositor confirmado para esta data.')}</Text>}
            {moreVendors}
          </>}
          {marketTab === 'about' && about}
          {marketTab === 'dates' && agenda}
          {marketTab === 'gallery' && gallery}
          {marketTab === 'reviews' && reviews}
        </View>
      </View>, { profileHero });
  }

  if (!vendor) return renderPage(null);

  return renderPage(
    <View style={[marketProfileStyles.sheet, marketProfileStyles.detailSheet, compact && ui.compactSurface]}>
      <Text style={marketProfileStyles.categoryEyebrow}>{t(categories[profile.category]).toUpperCase()}</Text>
      <Text accessibilityRole="header" style={marketProfileStyles.marketName}>{profile.name}</Text>
      <PublicationStatus profile={profile} />
      <RatingSummary value={profile.rating} />
      <View style={marketProfileStyles.locationLine}><Icon name="map-marker-outline" size={17} tint={color.muted} /><Text style={ui.body}>{cityLabel(profile.city)}</Text></View>
      <CategoryTags values={profile.categories ?? [profile.category]} />
      {profile.owned && <Button icon="pencil-outline" onPress={() => edit(profile)}>{t('Editar expositor')}</Button>}
      {profile.owned && <Button variant="secondary" icon="image-plus" onPress={() => setUploadProducts(true)}>{t('Adicionar / editar fotos')}</Button>}
      {uploadProducts && <ProductUploadLoader profile={profile} close={() => setUploadProducts(false)} saved={() => { setUploadProducts(false); changed(); }} />}
      {vendor.instagram && signedIn && <Button variant="secondary" social="instagram" onPress={() => openUrl(instagramUrl(vendor.instagram!))}>@{vendor.instagram}</Button>}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={marketProfileStyles.tabs}>
        {([{ id: 'info', label: t('Informações') }, { id: 'dates', label: t('Agenda') }, { id: 'gallery', label: t('Galeria') }, { id: 'reviews', label: t('Avaliações') }] as const).map(item =>
          <Pressable key={item.id} accessibilityRole="tab" accessibilityState={{ selected: marketTab === item.id }} onPress={() => setMarketTab(item.id)}
            style={[marketProfileStyles.tab, marketTab === item.id && marketProfileStyles.tabActive]}><Text style={[marketProfileStyles.tabText, marketTab === item.id && marketProfileStyles.tabTextActive]}>{item.label}</Text></Pressable>)}
      </ScrollView>
      <View style={marketProfileStyles.tabContent}>
        {marketTab === 'info' && <View style={marketProfileStyles.flatSection}><Text style={ui.label}>{t('Sobre o expositor')}</Text><Text style={ui.body}>{profile.description || t('Este expositor ainda não adicionou uma descrição.')}</Text></View>}
        {marketTab === 'info' && <VendorSubcategoryTags value={profile.subcategories} />}
        {marketTab === 'info' && (profile.photos_deferred ? <ProfileAlbum kind="vendor" id={id} album="products" revision={revision} /> :
          <ProfilePhotoGrid photos={profilePhotos} descriptions={profile.product_descriptions} />)}
        {marketTab === 'gallery' && gallery}
        {marketTab === 'dates' && <>
          {!!canceledAppearance && <Text accessibilityLiveRegion="polite" style={ui.body}>{canceledAppearance}</Text>}
          {vendor.appearances?.length ? <CardList>
            {vendor.appearances.slice(0, showAllAppearances ? undefined : 3).map(item => <VendorDate key={item.occurrence_id} item={item}
              vendorId={vendor.owned ? vendor.id : undefined} open={() => open('market', item.market_id)}
              canceled={() => { setCanceledAppearance(t('Participação cancelada.')); result.reload(); }} />)}
          </CardList> : <Empty title={t('Nenhuma participação futura')} body={t('As próximas feiras aparecerão aqui.')} />}
          {(vendor.appearances?.length ?? 0) > 3 && <Button variant="secondary" onPress={() => setShowAllAppearances(value => !value)}>{showAllAppearances ? t('Ver menos') : t('Ver mais')}</Button>}
        </>}
        {marketTab === 'reviews' && <Feedback profile={profile} kind="vendor" signedIn={signedIn} login={login} reload={result.reload} />}
      </View>
    </View>, { profileHero });
}

const marketProfileStyles = StyleSheet.create({
  hero: { height: 320, overflow: 'hidden', backgroundColor: color.light, position: 'relative' },
  heroImage: { width: '100%', height: '100%' },
  heroPlaceholder: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: color.light },
  heroPlaceholderText: { color: color.green, fontSize: 16, fontWeight: '800' },
  heroShare: { position: 'absolute', right: layout.pagePadding, top: 16 },
  compactHeroShare: { right: layout.compactPagePadding },
  sheet: { marginTop: -30, borderTopLeftRadius: 32, borderTopRightRadius: 32, paddingHorizontal: 20, paddingTop: 28,
    paddingBottom: 24, gap: 12, backgroundColor: color.paper, zIndex: 2 },
  detailSheet: { marginTop: 0 },
  categoryEyebrow: { color: color.green, fontSize: 13, lineHeight: 18, fontWeight: '900', letterSpacing: 1 },
  marketName: { color: color.ink, fontSize: 30, lineHeight: 36, fontWeight: '900', letterSpacing: -0.7 },
  ratingPill: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  ratingValue: { color: color.ink, fontSize: 18, lineHeight: 23, fontWeight: '900' },
  lineupPreview: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  lineupPreviewLabel: { flexShrink: 1 },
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
  reviewComment: { borderTopWidth: 1, borderTopColor: color.border, paddingTop: 12, gap: 4 },
  flatSection: { gap: 16, paddingVertical: 4 },
  dataRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 11 },
  dataIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: color.light, alignItems: 'center', justifyContent: 'center' },
  dataContent: { flex: 1, minWidth: 0, gap: 2 },
  dataLabel: { color: color.ink, fontSize: 14, lineHeight: 19, fontWeight: '800' },
  locationMap: { marginTop: 10 },
  vendorGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'flex-start' },
  vendorGridItem: { width: '48%', minWidth: 0, gap: 8 },
  lineupDate: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 14,
    backgroundColor: color.light, paddingHorizontal: 12, paddingVertical: 10 },
  lineupDateLabel: { flex: 1, minWidth: 0, color: color.green, fontSize: 22, lineHeight: 28, fontWeight: '800' },
  lineup: { gap: 10, borderRadius: 14, backgroundColor: color.surfaceStrong },
  lineupRow: { flexDirection: 'row', gap: 10 },
  lineupColumn: { flex: 1, minWidth: 0 },
  lineupLargeColumn: { flex: 1.2 },
  vendorGridCard: { gap: 9, paddingBottom: 8 },
  vendorTile: { flexGrow: 1, gap: 0, paddingBottom: 0, borderRadius: 14, overflow: 'hidden', backgroundColor: color.surface },
  vendorWideTile: { flexDirection: 'row' },
  vendorGridPhoto: { overflow: 'hidden', backgroundColor: color.light },
  vendorGridDetails: { gap: 9 },
  vendorTileDetails: { gap: 6, padding: 10 },
  vendorWideDetails: { flex: 1, minWidth: 0, justifyContent: 'center', padding: 12 },
  vendorGridIdentity: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  vendorGridIdentityText: { flex: 1, minWidth: 0, gap: 2 },
  vendorCategoryTag: { position: 'absolute', top: 8, left: 8, right: 8, alignItems: 'flex-end' },
  vendorCard: { minHeight: 190, padding: 14, borderRadius: 20, borderWidth: 1, borderColor: color.border, overflow: 'hidden', position: 'relative',
    backgroundColor: color.white, alignItems: 'center', justifyContent: 'flex-start', gap: 8,
    shadowColor: color.ink, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.05, shadowRadius: 10, elevation: 1 },
  vendorName: { color: color.ink, fontSize: 16, lineHeight: 20, fontWeight: '800', textAlign: 'center' },
  vendorRating: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  vendorRatingText: { color: color.muted, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  dateHeading: { flexDirection: 'row', alignItems: 'center', gap: 9 },
});

function ProductUploadLoader({ profile, close, saved }: { profile: Profile; close: () => void; saved: () => void }) {
  const load = useCallback((signal: AbortSignal) => profile.photos_deferred ? api.vendor(profile.id, signal) : Promise.resolve(profile), [profile]);
  const result = useResource(load);
  if (!result.value?.owned) return <Sheet title={t('Adicionar / editar fotos')} onClose={close}>
    <NetworkState {...result} retry={result.reload} />
    {!result.loading && !result.error && <Text style={ui.body}>{t('Este cadastro não está disponível.')}</Text>}
  </Sheet>;
  return <ProductUpload profile={result.value} close={close} saved={saved} />;
}

function ProductUpload({ profile, close, saved }: { profile: Profile; close: () => void; saved: () => void }) {
  const [photos, setPhotos] = useState(profile.photos ?? []);
  const [descriptions, setDescriptions] = useState(profile.product_descriptions ?? []);
  const [working, setWorking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState<'photos' | 'descriptions'>('photos');
  const [newPhotos, setNewPhotos] = useState<string[]>([]);
  return <Sheet title={step === 'photos' ? t('1. Selecionar fotos') : t('2. Descrever produtos')} onClose={close}>
    {step === 'photos' ? <>
    {!!photos.length && <>
      <Text style={ui.body}>{t('Toque em uma foto para editar o produto.')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {photos.map((photo, index) => <Pressable key={photo} accessibilityRole="button" accessibilityLabel={t('Editar produto {0}', index + 1)}
          onPress={() => { setNewPhotos([photo]); setStep('descriptions'); }} style={{ width: '30%', aspectRatio: 1 }}>
          <Image source={{ uri: photoUri(photo) }} resizeMode="cover" style={{ width: '100%', height: '100%', borderRadius: 12 }} />
        </Pressable>)}
      </View>
    </>}
    <PhotoField title="Fotos do serviço" showPreviews={false} maxPhotos={100} photos={photos} onWorking={setWorking} disabled={busy}
      hint={t('Selecione fotos e descreva cada produto abaixo. Até 100 fotos.')}
      onChange={next => {
        setNewPhotos(current => [...current.filter(photo => next.includes(photo)), ...next.filter(photo => !photos.includes(photo))]);
        setDescriptions(next.map(photo => descriptions[photos.indexOf(photo)] ?? ''));
        setPhotos(next); setStep('descriptions');
      }} />
    {!!newPhotos.length && <Button disabled={working} onPress={() => setStep('descriptions')}>{t('Continuar para descrições')}</Button>}
    </> : <>
    <Text style={ui.body}>{t('Descreva os produtos das fotos selecionadas.')}</Text>
    {photos.map((photo, index) => newPhotos.includes(photo) ? <View key={photo} style={{ gap: 10, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: color.border }}>
      <Image source={{ uri: photoUri(photo) }} resizeMode="cover" accessibilityLabel={t('Foto do produto {0}', index + 1)}
        style={{ width: '100%', aspectRatio: 1.8, borderRadius: 14 }} />
      <Field label={t('Descrição deste produto')} multiline value={descriptions[index] ?? ''} maxLength={2000}
        onChangeText={value => setDescriptions(current => photos.map((_, at) => at === index ? value : current[at] ?? ''))} />
      <Button variant="danger" icon="trash-can-outline" disabled={busy || working} onPress={() => {
        setPhotos(current => current.filter((_, at) => at !== index));
        setDescriptions(current => current.filter((_, at) => at !== index));
      }}>{t('Remover produto')}</Button>
    </View> : null)}
    <ErrorText>{error}</ErrorText>
    <Button busy={busy} disabled={working} onPress={() => { setBusy(true); void api.saveProducts(profile, photos, descriptions).then(saved)
      .catch(failure => setError(errorMessage(failure))).finally(() => setBusy(false)); }}>{t('Salvar fotos')}</Button>
    <Button variant="secondary" disabled={busy} onPress={() => setStep('photos')}>{t('Voltar às fotos')}</Button>
    </>}
  </Sheet>;
}

const vendorGridPhotos = StyleSheet.create({
  standard: { width: '100%', aspectRatio: 1.65, borderRadius: 10 },
  small: { width: '100%', aspectRatio: 1.45, maxHeight: 200 },
  large: { width: '100%', aspectRatio: 1.74, maxHeight: 200 },
  wide: { width: '48%', minHeight: 128 },
});

function VendorGridCard({ item, category, photo, layout = 'standard', open }: {
  item: Profile; category?: Category; photo?: string | null; layout?: keyof typeof vendorGridPhotos; open: () => void;
}) {
  const tile = layout !== 'standard';
  const wide = layout === 'wide';
  const rating = item.rating.average == null ? t('Sem avaliações') :
    item.rating.average.toLocaleString(locale(), { minimumFractionDigits: 1 }) + ` · ${item.rating.count}`;
  return <Pressable accessibilityRole="button" accessibilityLabel={t('Ver perfil de {0}', item.name)}
    accessibilityHint={category ? t(categories[category]) : undefined} onPress={open}
    style={({ pressed }) => [marketProfileStyles.vendorGridCard, tile && marketProfileStyles.vendorTile,
      wide && marketProfileStyles.vendorWideTile, pressed && { opacity: 0.72 }]}>
    <View style={[marketProfileStyles.vendorGridPhoto, vendorGridPhotos[layout]]}>
      {photo ? <Image source={{ uri: photoUri(photo) }} resizeMode="cover"
        style={[StyleSheet.absoluteFill, { width: '100%', height: '100%' }]} /> :
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Icon name={categoryIcons[category ?? item.category]} size={36} /></View>}
      {category && <View pointerEvents="none" style={marketProfileStyles.vendorCategoryTag}>
        <CategoryTags values={[category]} />
      </View>}
    </View>
    <View style={[marketProfileStyles.vendorGridDetails, tile && marketProfileStyles.vendorTileDetails,
      wide && marketProfileStyles.vendorWideDetails]}>
      <View style={marketProfileStyles.vendorGridIdentity}>
        <Avatar name={item.name} photo={item.cover} size={30} />
        <View style={marketProfileStyles.vendorGridIdentityText}>
          <Text numberOfLines={tile ? 2 : 1} style={{ color: color.ink, fontSize: 13, fontWeight: '800' }}>{item.name}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
            <Icon name="star" size={13} tint={color.goldInk} /><Text style={{ color: color.goldInk, fontSize: 12, flexShrink: 1 }}>{rating}</Text>
          </View>
        </View>
      </View>
      {!!item.description && <Text numberOfLines={wide ? 3 : 2} style={{ color: color.muted, fontSize: 13, lineHeight: 18 }}>{item.description}</Text>}
    </View>
  </Pressable>;
}

function ConfirmedLineup({ lineup, hasMore, openVendor }: { lineup: Profile[]; hasMore: boolean; openVendor: (id: string) => void }) {
  const rows = bentoRows(lineupTiles(lineup, !hasMore));

  return <View style={marketProfileStyles.lineup}>
    {rows.map((row, rowIndex) => {
      const [left] = row;
      const wide = row.length === 1;
      return <View key={left.category + ':' + left.item.id} style={marketProfileStyles.lineupRow}>
        {row.map(({ category, item, photo }, index) => {
          const large = !wide && index === rowIndex % 2;
          return <View key={category + ':' + item.id}
            style={[marketProfileStyles.lineupColumn, large && marketProfileStyles.lineupLargeColumn]}>
            <VendorGridCard item={item} category={category} photo={photo} layout={wide ? 'wide' : large ? 'large' : 'small'}
              open={() => openVendor(item.id)} />
          </View>;
        })}
      </View>;
    })}
  </View>;
}

const rosterCategoryOrder: Category[] = ['music', ...categoryKeys.filter(category => category !== 'music')];

const rosterCategoryLabel = (category?: OpeningCategory) =>
  category === undefined ? t('Todas as categorias') : category === 'any' ? t('Qualquer categoria') : t(categories[category]);

const rosterFilters: { status: RosterFilter['status']; label: string; empty: string }[] = [
  { status: 'applied', label: 'Pendentes', empty: 'Nenhuma inscrição aguardando aprovação para esta data.' },
  { status: 'open', label: 'Abertas', empty: 'Nenhuma vaga aberta para esta data.' },
  { status: 'confirmed', label: 'Confirmadas', empty: 'Nenhuma participação confirmada para esta data.' },
  { status: 'canceled', label: 'Canceladas', empty: 'Nenhuma vaga ou participação cancelada para esta data.' },
];

function RosterDatePicker({ dates, date, chooseDate, showEnded = false }: {
  dates: MarketDate[]; date: MarketDate; chooseDate: (id: string) => void; showEnded?: boolean;
}) {
  const [choosing, setChoosing] = useState(false);
  const label = (item: MarketDate) => dateAndTime(item.day, item.starts, item.ends) +
    (item.canceled ? t(' · Cancelada') : showEnded && item.ended ? ' · ' + t('Data encerrada') : '');
  return <>
    <Text style={ui.label}>{t('Data da feira')}</Text>
    <PickerField icon="calendar-blank-outline" value={label(date)} expanded={choosing} onPress={() => setChoosing(true)} />
    {choosing && <Sheet title={t('Escolher data da feira')} onClose={() => setChoosing(false)}>
      {dates.map(item => <Button key={item.id} variant={item.id === date.id ? 'primary' : item.canceled ? 'danger' : 'secondary'}
        onPress={() => { chooseDate(item.id); setChoosing(false); }}>{label(item)}</Button>)}
    </Sheet>}
  </>;
}

function MarketSummary({ market, initialDateId, revision }: { market: Market; initialDateId?: string; revision: number }) {
  const [selectedId, setSelectedId] = useState(initialDateId);
  const loadDates = useCallback((signal: AbortSignal) => api.marketSummaryDates(market.id, signal), [market.id]);
  const datesResult = useResource(loadDates, revision);
  const dates = datesResult.value ?? [];
  const date = dates.find(item => item.id === selectedId) ?? dates[0];
  const dateId = date?.id;
  const loadSummary = useCallback((signal: AbortSignal) => dateId ? api.marketDateSummary(dateId, signal) : Promise.resolve(null), [dateId]);
  const summaryResult = useResource(loadSummary, revision, !!dateId);
  const summary = summaryResult.value;
  const labels = {
    confirmed: 'Participações confirmadas',
    pending: 'Aprovações pendentes',
    open: 'Anúncios com vagas abertas',
    canceled: 'Participações canceladas',
  } as const;
  const countKeys = summary?.ended || summary?.canceled
    ? ['confirmed', 'canceled'] as const : ['confirmed', 'pending', 'open', 'canceled'] as const;

  return <>
    <Text accessibilityRole="header" style={ui.sectionTitle}>{market.name}</Text>
    <NetworkState {...datesResult} retry={datesResult.reload} />
    {date ? <RosterDatePicker dates={dates} date={date} chooseDate={setSelectedId} showEnded /> :
      datesResult.value && <Empty icon="calendar-blank-outline" title={t('Nenhuma data cadastrada')} body={t('Cadastre uma data para acompanhar o resumo.')} />}
    <NetworkState {...summaryResult} retry={summaryResult.reload} />
    {summary && <>
      {summary.canceled ? <StatusTag warning>{t('Data cancelada')}</StatusTag> :
        summary.ended && <StatusTag>{t('Data encerrada')}</StatusTag>}
      <View style={rosterStyles.summaryMetrics}>
        {countKeys.map(key => <View key={key} style={rosterStyles.summaryMetric}>
          <Text style={ui.sectionTitle}>{summary.counts[key].toLocaleString(locale())}</Text>
          <Text style={ui.small}>{t(labels[key])}</Text>
        </View>)}
      </View>
      {summary.ended && !summary.canceled && <Panel>
        <Text accessibilityRole="header" style={ui.sectionTitle}>{t('Expositores mais bem avaliados')}</Text>
        <Text style={ui.small}>{t('Classificação dos expositores confirmados para esta data pelas avaliações gerais de seus perfis.')}</Text>
        {summary.vendors.length ? summary.vendors.map(vendor => <View key={vendor.id} style={rosterStyles.summaryVendor}>
          <Text style={ui.label}>{vendor.name}</Text>
          <RatingSummary value={{ average: vendor.average, count: vendor.count, mine: null }} compact />
        </View>) : <Text style={ui.body}>{t('Nenhum expositor confirmado tem avaliações.')}</Text>}
      </Panel>}
    </>}
  </>;
}

function RosterCategoryTiles({ category, listings, create, show, creationDisabled }: {
  category: OpeningCategory; listings: DateRosterListing[]; create: () => void;
  show: (status: 'open' | 'confirmed') => void; creationDisabled: boolean;
}) {
  const open = new Map<string, number>();
  const applications = new Map<string, number>();
  let confirmed = 0;
  for (const item of listings) {
    if (item.status === 'open') open.set(item.opening_id, Math.max(open.get(item.opening_id) ?? 0, item.pending_approvals ?? 0));
    else if (item.status === 'applied') applications.set(item.opening_id, (applications.get(item.opening_id) ?? 0) + 1);
    else if (item.status === 'confirmed') confirmed += 1;
  }
  const pending = [...open].reduce((count, [id, total]) => count + Math.max(total, applications.get(id) ?? 0), 0);
  const label = rosterCategoryLabel(category);

  return <View style={rosterStyles.tiles}>
    <Pressable accessibilityRole="button" accessibilityLabel={t('Criar vaga para expositor · ') + label}
      disabled={creationDisabled} aria-disabled={creationDisabled} onPress={create}
      style={({ pressed }) => [rosterStyles.tile, rosterStyles.createTile, (pressed || creationDisabled) && ui.pressed]}>
      <Icon name="plus-circle-outline" size={26} />
      <Text style={rosterStyles.tileLabel}>{t('Criar vaga')}</Text>
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel={label + t(' · Vagas abertas · ') + open.size +
        (pending ? ' · ' + pending + (pending === 1 ? t(' aprovação pendente') : t(' aprovações pendentes')) : '')}
      onPress={() => show('open')} style={({ pressed }) => [rosterStyles.tile, pressed && ui.pressed]}>
      <Icon name="bullhorn-outline" size={26} />
      <Text style={rosterStyles.tileLabel}>{t('Vagas abertas')}</Text>
      <Text style={ui.sectionTitle}>{open.size}</Text>
      {pending > 0 && <Text style={rosterStyles.pending}>{pending} {pending === 1 ? 'pendente' : 'pendentes'}</Text>}
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel={label + t(' · Confirmados · ') + confirmed}
      onPress={() => show('confirmed')} style={({ pressed }) => [rosterStyles.tile, pressed && ui.pressed]}>
      <Icon name="account-check-outline" size={26} />
      <Text style={rosterStyles.tileLabel}>{t('Confirmados')}</Text>
      <Text style={ui.sectionTitle}>{confirmed}</Text>
    </Pressable>
  </View>;
}

function DateRoster({ date, city, revision, details, create, show, renderVendor, openListing, renderApprovals }: {
  date: MarketDate; city: City; revision: number; details?: RosterDetails;
  create: (category: OpeningCategory) => void; show: (filter: RosterFilter) => void;
  renderVendor: (vendor: Profile, listing: DateRosterListing) => ReactNode; openListing: (id: string) => void;
  renderApprovals: (category?: OpeningCategory) => ReactNode;
}) {
  const [choosingCategory, setChoosingCategory] = useState(false);
  const approvals = details?.filter.status === 'applied';
  const overview = !details;
  const load = useCallback((signal: AbortSignal) => approvals ? Promise.resolve([]) : api.dateRoster(date.id, signal, overview),
    [date.id, approvals, overview]);
  const result = useResource(load, revision);
  const listings = result.value;
  const network = <NetworkState {...result} retry={result.reload} />;

  if (!details) {
    if (!listings) return network;
    const summaryCategories: OpeningCategory[] = [...rosterCategoryOrder];
    if (listings.some(item => item.category === 'any')) summaryCategories.push('any');
    const pending = listings.filter(item => item.status === 'applied').length;
    return <>
      <View style={circuit.row}>
        <Chip icon="clock-outline" label={t('Aprovações pendentes') + (pending ? ' (' + pending + ')' : '')}
          onPress={() => show({ status: 'applied' })} />
        <Chip icon="close-circle-outline" label={t('Canceladas')} onPress={() => show({ status: 'canceled' })} />
      </View>
      {summaryCategories.map(category => <View key={category} style={rosterStyles.category}>
        <Text accessibilityRole="header" style={ui.sectionTitle}>{rosterCategoryLabel(category)}</Text>
        <RosterCategoryTiles category={category} listings={listings.filter(item => item.category === category)}
          creationDisabled={date.canceled || !!date.ended} create={() => create(category)} show={status => show({ category, status })} />
      </View>)}
    </>;
  }

  const { filter, changeFilter } = details;
  const rows = listings?.filter(item => item.status === filter.status && (!filter.category || item.category === filter.category));
  const categoryChoices: (OpeningCategory | undefined)[] = [undefined, ...rosterCategoryOrder, 'any'];

  return <>
    <View style={rosterStyles.filters}>
      <Text style={ui.label}>{t('Categoria')}</Text>
      <PickerField icon={filter.category && filter.category !== 'any' ? categoryIcons[filter.category] : 'shape-outline'}
        value={rosterCategoryLabel(filter.category)} expanded={choosingCategory} onPress={() => setChoosingCategory(true)} />
      {choosingCategory && <Sheet title={t('Filtrar por categoria')} onClose={() => setChoosingCategory(false)}>
        {categoryChoices.map(category => <Button key={category ?? 'all'} variant={filter.category === category ? 'primary' : 'secondary'} onPress={() => {
          setChoosingCategory(false);
          changeFilter({ ...filter, category });
        }}>{rosterCategoryLabel(category)}</Button>)}
      </Sheet>}
    </View>
    <View style={rosterStyles.category}>
      <Text style={ui.label}>{t('Situação')}</Text>
      <View style={circuit.row}>{rosterFilters.map(option => <Chip key={option.status} label={t(option.label)}
        selected={option.status === filter.status} onPress={() => changeFilter({ ...filter, status: option.status })} />)}</View>
    </View>
    {approvals ? renderApprovals(filter.category) : <>
      {network}
      {rows?.length === 0 && <Text style={ui.body}>{t(rosterFilters.find(item => item.status === filter.status)?.empty ?? '')}</Text>}
      <CardList>
        {rows?.map(item => <Panel key={item.id}>
          <StatusTag warning={item.status === 'canceled'}>{t(item.label)}</StatusTag>
          <PendingApprovalTag count={item.pending_approvals} />
          {!!item.title && <Text style={ui.sectionTitle}>{item.title}</Text>}
          <CategoryTags values={[item.category]} />
          <Text style={ui.small}>{feeLabel(item.fee_cents, item.fee_frequency, city)}</Text>
          {!!item.note && <Text style={ui.body}>{item.note}</Text>}
          {item.vendor && renderVendor(item.vendor, item)}
          <Button variant="secondary" onPress={() => openListing(item.opening_id)}>{t('Ver vaga')}</Button>
        </Panel>)}
      </CardList>
    </>}
  </>;
}

const rosterStyles = StyleSheet.create({
  summaryMetrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  summaryMetric: { flexBasis: '46%', flexGrow: 1, gap: 4, padding: 14, borderRadius: 16,
    backgroundColor: color.white, borderWidth: 1, borderColor: color.border },
  summaryVendor: { borderTopWidth: 1, borderTopColor: color.border, paddingTop: 12, gap: 4 },
  category: { borderTopWidth: 1, borderTopColor: color.border, paddingTop: 16, gap: 8 },
  filters: { gap: 8, marginTop: 4 },
  tiles: { flexDirection: 'row', alignItems: 'stretch', gap: 8, marginTop: 8 },
  tile: { flex: 1, minWidth: 0, minHeight: 134, alignItems: 'center', justifyContent: 'center', gap: 7,
    paddingHorizontal: 5, paddingVertical: 13, borderRadius: 16, backgroundColor: color.white,
    borderWidth: 1, borderColor: color.border },
  createTile: { backgroundColor: color.light },
  tileLabel: { color: color.ink, fontSize: 13, lineHeight: 17, fontWeight: '700', textAlign: 'center' },
  pending: { maxWidth: '100%', color: color.danger, backgroundColor: color.dangerSurface, borderRadius: 8,
    paddingHorizontal: 5, paddingVertical: 4, fontSize: 11, lineHeight: 15, fontWeight: '800', textAlign: 'center' },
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

      <Text style={ui.body}>{t('Seu negócio sairá da lista de expositores desta data.')}</Text>

      <ErrorText>{error}</ErrorText>

      <Button variant="danger" busy={busy} onPress={() => void cancelDate()}>{t('Confirmar cancelamento')}</Button>

      <Button variant="secondary" disabled={busy} onPress={() => setConfirm(false)}>{t('Voltar')}</Button>

    </> : <Button variant="danger" onPress={() => setConfirm(true)}>{t('Cancelar minha participação')}</Button>}

  </Panel>;

}

function Feedback({ kind, profile, signedIn, login, reload }: {

  kind: Kind; profile: Profile; signedIn: boolean; login?: () => void; reload: () => void;

}) {

  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const loadComments = useCallback((offset: number, signal: AbortSignal) =>
    api.reviewComments(kind, profile.id, offset, signal), [kind, profile.id]);
  const comments = usePagedResource(loadComments);
  const myRating = profile.rating.mine;
  const canAddComment = !myRating || (comments.value && !comments.value.mineHasComment);
  const commentDate = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' });

  const [reporting, setReporting] = useState(false);
  const [blocking, setBlocking] = useState(false);

  const [reason, setReason] = useState('');

  const [busy, setBusy] = useState(false);

  const [message, setMessage] = useState('');

  async function submit(action: 'report' | 'rate' | 'block') {
    if (busy) return;

    setMessage('');

    setBusy(true);

    try {

      if (action === 'report') {
        await api.report(kind, profile.id, reason.trim());
        setReporting(false);
        setReason('');
        setMessage(t('Denúncia enviada.'));
      } else if (action === 'block') {
        await api.blockProfile(kind, profile.id);
        reload();
      } else {
        await api.rate(kind, profile.id, myRating ?? stars, comment.trim());
        setComment('');
        comments.reload();
        reload();
      }

    } catch (failure) { setMessage(errorMessage(failure)); }

    finally { setBusy(false); }

  }

  return <>
    <Panel>
      <Text accessibilityRole="header" style={ui.sectionTitle}>{t('Comentários')}</Text>
      <RatingSummary value={profile.rating} />
      <NetworkState {...comments} retry={comments.reload} />
      {comments.items?.length === 0 && <Text style={ui.body}>{t('Ainda não há comentários.')}</Text>}
      {comments.items?.map((item, index) => <View key={item.created_at + '/' + index} style={marketProfileStyles.reviewComment}>
        <View style={circuit.row}>
          <Icon name="star" size={16} tint={color.goldInk} />
          <Text style={ui.label}>{item.stars} {t('de 5')}</Text>
          <Text style={ui.small}>{commentDate.format(new Date(item.created_at))}</Text>
        </View>
        <Text style={ui.body}>{item.comment}</Text>
      </View>)}
      {comments.more && <Button variant="secondary" busy={comments.moreBusy} onPress={comments.loadMore}>{t('Ver mais comentários')}</Button>}
      <ErrorText>{comments.moreError}</ErrorText>
    </Panel>
    {!signedIn && login && <Button variant="secondary" onPress={login}>{t('Entrar para avaliar')}</Button>}
    {signedIn && !profile.owned && <Panel>
      {myRating ? <Text style={ui.body}>{t('Sua avaliação ·') + ' '}{myRating}{' ' + t('de 5')}</Text> : <>
        <Text accessibilityRole="header" style={ui.sectionTitle}>{kind === 'market' ? t('Avaliar feira') : t('Avaliar expositor')}</Text>
        <View style={circuit.row}>{[1, 2, 3, 4, 5].map(value => <Chip key={value}
          label={value + (value === 1 ? t(' estrela') : t(' estrelas'))} icon={value <= stars ? 'star' : 'star-outline'}
          selected={value === stars} onPress={() => setStars(value)} />)}</View>
      </>}
      {canAddComment && <>
        <Field label={myRating ? t('Adicionar comentário') : t('Comentário (opcional)')} multiline maxLength={600}
          value={comment} onChangeText={setComment} editable={!busy} />
        <Button busy={busy} disabled={myRating ? !comment.trim() : !stars} onPress={() => void submit('rate')}>
          {myRating ? t('Enviar comentário') : t('Enviar avaliação')}
        </Button>
      </>}
      <Button variant="secondary" icon="flag-outline" disabled={busy} onPress={() => {
        setBlocking(false);
        setReporting(value => !value);
      }}>{t('Denunciar perfil')}</Button>
      {reporting && <>
        <Field icon="flag-outline" label={t('Motivo da denúncia')} value={reason} onChangeText={setReason} maxLength={600} multiline />
        <Button busy={busy} disabled={reason.trim().length < 5} onPress={() => void submit('report')}>{t('Enviar denúncia')}</Button>
      </>}
      {blocking ? <>
        <Text style={ui.body}>{t('As publicações deste perfil ficarão ocultas. Você pode desbloqueá-lo em Conta.')}</Text>
        <Button variant="danger" busy={busy} onPress={() => void submit('block')}>{t('Confirmar bloqueio')}</Button>
        <Button variant="secondary" disabled={busy} onPress={() => setBlocking(false)}>{t('Cancelar')}</Button>
      </> : <Button variant="secondary" disabled={busy} onPress={() => {
        setReporting(false);
        setBlocking(true);
      }}>{t('Bloquear perfil')}</Button>}
      <Text accessibilityLiveRegion="polite" style={ui.small}>{message}</Text>
    </Panel>}
  </>;

}

type RegistrationStep = 'identity' | 'details' | 'schedule' | 'photos' | 'review';
const vendorRegistrationSteps: readonly RegistrationStep[] = ['identity', 'details', 'photos', 'review'];
const marketRegistrationSteps: readonly RegistrationStep[] = ['identity', 'details', 'schedule', 'photos', 'review'];
const registrationTitles = {
  identity: 'Dados do perfil', details: 'Localização e categorias', schedule: 'Datas e horários',
  photos: 'Fotos', review: 'Revisar cadastro',
};
const registrationInstructions = {
  identity: 'Informe o nome e o WhatsApp com DDD. A foto de perfil é opcional.',
  details: 'Escolha a cidade e pelo menos uma categoria.',
  schedule: 'Escolha uma agenda semanal ou datas específicas e informe os horários da feira.',
  photos: 'Adicione fotos para apresentar seu perfil. Você pode pular esta etapa.',
  review: 'Confira os dados antes de publicar. Use Editar para corrigir uma seção.',
};
const weekDays = () => getLanguage() === 'en' ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  : ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

type ProfileEditorProps = {
  kind: Kind; initial?: Profile; done: (id: string, city: City) => void; deleted: () => void; cancel: () => void; scrollToTop: () => void;
  renderPage: RenderPage;
};

export function ExistingProfileEditor({ id, kind, ...props }: Omit<ProfileEditorProps, 'initial'> & { id: string }) {
  const load = useCallback((signal: AbortSignal) => kind === 'market' ? api.marketManagement(id, signal, true) : api.vendor(id, signal), [id, kind]);
  const result = useResource<Profile | null>(load);

  if (!result.value?.owned) return props.renderPage(<>
    <NetworkState {...result} retry={result.reload} />
    {!result.loading && !result.error && <Empty title={t('Perfil indisponível')} body={t('Este cadastro não está disponível.')} />}
  </>);

  return <ProfileEditor {...props} kind={kind} initial={result.value} />;
}

export function ProfileEditor({ kind, initial, done, deleted, cancel, scrollToTop, renderPage }: ProfileEditorProps) {

  const compact = useCompactLayout();
  const market = kind === 'market';
  const base = initial as Market | undefined;

  const [name, setName] = useState(initial?.name ?? '');

  const [ownerName, setOwnerName] = useState(initial?.owner_name ?? '');

  const [description, setDescription] = useState(initial?.description ?? '');

  const [profileCategories, setProfileCategories] = useState<Category[]>(initial?.categories ?? (initial ? [initial.category] : []));
  const [subcategories, setSubcategories] = useState<VendorSubcategories>(initial?.subcategories ?? {});
  const [foodSubcategoriesOpen, setFoodSubcategoriesOpen] = useState(false);

  const defaultCity = useDefaultCity();
  const [city, setCity] = useState<City | undefined>(initial?.city ?? defaultCity);

  const [address, setAddress] = useState(base?.address ?? '');

  const [point, setPoint] = useState<Point | null>(base && market ? marketPoint(base) : null);
  const [locationBusy, setLocationBusy] = useState(false);
  const [locationError, setLocationError] = useState('');
  const [lookupPoint, setLookupPoint] = useState<Point>();
  const [addressSearch, setAddressSearch] = useState('');
  const [mapVersion, setMapVersion] = useState(0);
  const locationRevision = useRef(0);
  const locationStarted = useRef(false);

  const locateMarket = useCallback(async () => {
    const revision = ++locationRevision.current;
    setLocationBusy(true); setLocationError('');
    setAddressSearch('');
    try {
      const found = await readDevicePoint();
      if (revision !== locationRevision.current) return;
      setPoint(found); setLookupPoint(found); setMapVersion(value => value + 1);
    } catch (failure) {
      if (revision === locationRevision.current) setLocationError(failure instanceof Error ? failure.message : t('Informe o endereço ou marque o ponto no mapa.'));
    } finally { if (revision === locationRevision.current) setLocationBusy(false); }
  }, []);

  useEffect(() => {
    if (!lookupPoint) return;
    const revision = locationRevision.current;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      reverseAddress(lookupPoint, controller.signal).then(found => {
        if (revision !== locationRevision.current || controller.signal.aborted) return;
        if (found.address) setAddress(found.address);
        else setLocationError(t('Ponto selecionado. Complete o endereço da feira.'));
        if (found.city) setCity(found.city);
        else setLocationError(t('Confira a cidade e o endereço do ponto selecionado.'));
      }).catch(() => {
        if (!controller.signal.aborted && revision === locationRevision.current)
          setLocationError(t('Ponto selecionado. Não foi possível buscar o endereço; preencha-o manualmente.'));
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
        setPoint(found.point); setMapVersion(value => value + 1);
        if (found.city) setCity(found.city);
      }).catch(() => {
        if (!controller.signal.aborted && revision === locationRevision.current)
          setLocationError(t('Endereço não encontrado. Continue digitando ou marque o ponto no mapa.'));
      }).finally(() => {
        if (!controller.signal.aborted && revision === locationRevision.current) setLocationBusy(false);
      });
    }, 850);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [addressSearch, city, kind]);

  const [phone, setPhone] = useState(initial?.phone ?? '');

  useEffect(() => {

    if (initial) return;

    const controller = new AbortController();

    api.accountProfile(controller.signal).then(profile => {

      if (!controller.signal.aborted) { setOwnerName(value => value || profile.name || ''); setPhone(value => value || profile.phone || ''); }

    }).catch(() => {});

    return () => controller.abort();

  }, [initial]);

  const [photos, setPhotos] = useState(initial?.photos ?? []);
  const [heroPhotos, setHeroPhotos] = useState(initial?.hero_photos ?? (market ? initial?.photos ?? [] : []));
  const [profileSection, setProfileSection] = useState<'identity' | 'details' | 'products' | 'hero'>();
  const [registrationStep, setRegistrationStep] = useState<RegistrationStep>('identity');
  const [returnToReview, setReturnToReview] = useState(false);
  const [showValidation, setShowValidation] = useState(false);
  const [productDescriptions, setProductDescriptions] = useState(initial?.product_descriptions ?? []);

  const [photoBusy, setPhotoBusy] = useState(false);

  const [avatar, setAvatar] = useState(initial?.cover ?? null);

  const [avatarBusy, setAvatarBusy] = useState(false);

  const [instagram, setInstagram] = useState(initial?.instagram ?? '');

  const [busy, setBusy] = useState(false);

  const [error, setError] = useState('');

  const [dateMode, setDateMode] = useState<'weekly' | 'custom'>('weekly');
  const [firstDay, setFirstDay] = useState(today(city));
  const [lastDay, setLastDay] = useState('');
  const [weekdays, setWeekdays] = useState([6]);
  const [customDays, setCustomDays] = useState([today(city)]);
  const [starts, setStarts] = useState('09:00');
  const [ends, setEnds] = useState('17:00');

  const [confirmDelete, setConfirmDelete] = useState(false);

  const [deleteError, setDeleteError] = useState('');

  const formBusy = busy || photoBusy || avatarBusy;
  const registrationSteps = market ? marketRegistrationSteps : vendorRegistrationSteps;
  const stepIndex = registrationSteps.indexOf(registrationStep);
  const profileNameLabel = market ? t('Nome da feira') : t('Nome de exposição');
  const handle = market ? null : normalizeInstagram(instagram);
  const normalizedPhone = normalizeCircuitoPhone(phone, cityCountry(city));
  const selectedSubcategories = Object.fromEntries(profileCategories.flatMap(category =>
    subcategories[category]?.length ? [[category, subcategories[category]]] : []));

  const goToStep = useCallback((step: RegistrationStep, editFromReview = false) => {
    setRegistrationStep(step);
    setReturnToReview(editFromReview);
    setShowValidation(false);
    setError('');
    Keyboard.dismiss();
    scrollToTop();
  }, [scrollToTop]);

  useEffect(() => {
    if (!initial && market && registrationStep === 'details' && !locationStarted.current) {
      locationStarted.current = true;
      void locateMarket();
    }
  }, [initial, locateMarket, market, registrationStep]);

  const goBack = useCallback(() => {
    if (formBusy) return;
    if (returnToReview) goToStep('review');
    else if (stepIndex > 0) goToStep(registrationSteps[stepIndex - 1]);
    else cancel();
  }, [cancel, formBusy, goToStep, registrationSteps, returnToReview, stepIndex]);

  useEffect(() => {
    if (initial || Platform.OS === 'web') return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { goBack(); return true; });
    return () => listener.remove();
  }, [goBack, initial]);

  function validationFor(step: RegistrationStep): string {
    if (step === 'identity') {
      if (name.trim().length < 2) return market ? t('Informe o nome da feira.') : t('Informe o nome de exposição.');
      if (!market && ownerName.trim().length < 2) return errorMessage({ message: 'invalid_owner_name' });
      if (!normalizedPhone) return errorMessage({ message: 'invalid_phone' });
      if (!market && instagram.trim() && !handle) return errorMessage({ message: 'invalid_instagram' });
    }
    if (step === 'details') {
      if (!city) return t('Selecione o estado e a cidade em Escolher cidade.');
      if (market && address.trim().length < 2) return t('Informe o endereço da feira.');
      if (!profileCategories.length) return t('Selecione pelo menos uma categoria.');
    }
    if (step === 'schedule' && market && !initial) {
      if (!validTime(starts) || !validTime(ends)) return t('Use o formato HH:MM para os horários. Exemplo: 09:00.');
      if (starts >= ends) return t('O horário de término precisa ser depois do início.');
      const minimumDay = today(city);
      if (dateMode === 'custom') {
        if (!customDays.length || customDays.some(day => !day || day < minimumDay)) return t('Escolha todas as datas da feira a partir de hoje.');
        if (new Set(customDays).size !== customDays.length) return t('Selecione uma data diferente para cada ocorrência.');
        return '';
      }
      if (!firstDay || firstDay < minimumDay) return t('Escolha uma data inicial a partir de hoje.');
      if (!weekdays.length) return t('Selecione pelo menos um dia da semana.');
      if (lastDay && (lastDay < firstDay || lastDay > addDays(firstDay, 365))) return t('A data final deve estar até 365 dias após a data inicial.');
      if (lastDay) {
        const firstWeekday = new Date(firstDay + 'T00:00:00Z').getUTCDay();
        const nextOccurrence = Math.min(...weekdays.map(day => (day - firstWeekday + 7) % 7));
        if (addDays(firstDay, nextOccurrence) > lastDay) return t('O período precisa incluir pelo menos um dos dias da semana selecionados.');
      }
    }
    return '';
  }

  function nextStep() {
    if (formBusy) return;
    if (validationFor(registrationStep)) { setShowValidation(true); return; }
    goToStep(returnToReview ? 'review' : registrationSteps[stepIndex + 1]);
  }

  async function pickAvatar() {

    setAvatarBusy(true);

    setError('');

    try {

      const image = await chooseAvatar();

      if (image) setAvatar(image);

    } catch { setError(t('Não foi possível preparar a foto de perfil. Escolha outra imagem.')); }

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
    if (formBusy) return;
    for (const step of registrationSteps) {
      const issue = validationFor(step);
      if (!issue) continue;
      if (initial) setError(issue);
      else { goToStep(step, true); setShowValidation(true); }
      return;
    }
    if (!city || !normalizedPhone) return;

    setBusy(true);
    setError('');
    const primary = initial && profileCategories.includes(initial.category) ? initial.category : profileCategories[0];
    const values: ProfileDraft = {
      name, description, category: primary, city_id: city.id, phone: normalizedPhone, photos,
      product_descriptions: market ? undefined : photos.map((_, index) => productDescriptions[index] ?? ''),
      hero_photos: heroPhotos, published: true, address, lat: point?.lat, lng: point?.lng,
      avatar, categories: profileCategories,
      ...(market ? {} : { instagram: handle, owner_name: ownerName.trim(), subcategories: selectedSubcategories }),
    };

    try {
      const id = market && !initial ? await api.registerMarket(values, {
        mode: dateMode, first_day: firstDay, last_day: lastDay, weekdays, days: customDays, starts, ends,
      }) : await api.saveProfile(kind, initial?.id ?? null, values, initial);
      done(id, city);
    } catch (failure) {
      if (!initial && market && typeof failure === 'object' && failure && 'message' in failure &&
        failure.message === 'invalid_schedule') goToStep('schedule', true);
      setError(errorMessage(failure));
    } finally { setBusy(false); }
  }

  function renderIdentity() {
    return <>
      <View style={registrationStyles.identity}>
        <Avatar name={name} photo={avatar} size={62} />
        <View style={registrationStyles.fill}>
          <Field label={profileNameLabel} value={name} onChangeText={setName} maxLength={80} />
        </View>
      </View>
      {!market && <Field icon="account-outline" label={t('Nome do responsável')} value={ownerName} onChangeText={setOwnerName} maxLength={100} />}
      {!initial && <PhoneField business city={city} value={phone} onChange={setPhone} />}
      {!market && <Field label={t('Instagram (opcional)')} social="instagram" value={instagram}
        onChangeText={setInstagram} autoCapitalize="none" autoCorrect={false} />}
      <Button variant="secondary" icon="camera-plus-outline" disabled={busy || photoBusy} busy={avatarBusy} onPress={() => void pickAvatar()}>
        {avatar ? t('Trocar foto de perfil') : t('Adicionar foto de perfil')}
      </Button>
      {avatar && <Button variant="danger" disabled={formBusy} onPress={() => setAvatar(null)}>{t('Remover foto de perfil')}</Button>}
    </>;
  }

  function toggleCategory(key: Category) {
    const selected = profileCategories.includes(key);
    setProfileCategories(current => selected ? current.filter(value => value !== key) : [...current, key]);
    if (!market && key === 'food' && !selected) openFoodSubcategories();
  }

  function openFoodSubcategories() {
    Keyboard.dismiss();
    setFoodSubcategoriesOpen(true);
  }

  function closeFoodSubcategories() {
    Keyboard.dismiss();
    setFoodSubcategoriesOpen(false);
  }

  function renderFoodSubcategories() {
    return <FoodSubcategoryFields labels={subcategories.food ?? []}
      onChange={labels => setSubcategories(current => ({ ...current, food: labels }))} />;
  }

  const foodSubcategoryDone = <Button icon="check" onPress={closeFoodSubcategories}>{t('Concluir')}</Button>;

  function renderDetails() {
    return <>
      {initial && <PhoneField business city={city} value={phone} onChange={setPhone} />}
      <CityField city={city} onChange={value => {
        if (value?.id === city?.id) return;
        ++locationRevision.current;
        setLocationBusy(false);
        setLocationError('');
        setCity(value);
        setPoint(null);
        setLookupPoint(undefined);
      }} />
      {market && <>
        <Field icon="map-marker-outline" label={t('Endereço da feira')} value={address} maxLength={160} onChangeText={value => {
          ++locationRevision.current;
          setLocationBusy(false);
          setLocationError('');
          setLookupPoint(undefined);
          if (!initial) setPoint(null);
          setAddress(value);
          setAddressSearch(value);
        }} />
        <Button variant="secondary" icon="crosshairs-gps" busy={locationBusy} onPress={() => void locateMarket()}>
          {t('Usar meu endereço atual')}
        </Button>
        <ErrorText>{t(locationError)}</ErrorText>
        {(city || point) && <MapPicker key={(city?.id ?? 'gps') + '/' + mapVersion} city={city} point={point} onChange={value => {
          ++locationRevision.current;
          setLocationBusy(false);
          setLocationError('');
          setAddressSearch('');
          setPoint(value);
          setLookupPoint(value);
        }} />}
      </>}
      <SectionHeading>{t('Categorias')}</SectionHeading>
      <View style={circuit.row}>{categoryKeys.map(key => <Chip key={key} icon={categoryIcons[key]} label={t(categories[key])}
        selected={profileCategories.includes(key)} onPress={() => toggleCategory(key)} />)}</View>
      {!market && <>
        {profileCategories.includes('food') && <>
          <VendorSubcategoryTags value={{ food: subcategories.food ?? [] }} />
          <Button variant="secondary" icon="pencil-outline" onPress={openFoodSubcategories}>
            {t('Configurar subcategorias de comidas e bebidas')}
          </Button>
        </>}
        <VendorSubcategoryFields selected={profileCategories.filter(key => key !== 'food')} value={subcategories} onChange={setSubcategories} />
      </>}
      <Field icon="text-box-outline" label={market ? t('Sobre a feira (opcional)') : t('Sobre o negócio (opcional)')}
        multiline value={description} onChangeText={setDescription} maxLength={1500} />
    </>;
  }

  function renderHeroPhotos() {
    return <PhotoField maxPhotos={10} photos={heroPhotos} onChange={setHeroPhotos} onWorking={setPhotoBusy}
      disabled={formBusy} title={t('Fotos da capa')} addLabel={t('Adicionar fotos da capa')}
      hint={t('Adicione até 10 fotos para o topo do perfil.')} />;
  }

  function renderGallery() {
    return <>
      <PhotoField showPreviews={market} maxPhotos={market ? 10 : 100} photos={photos} onChange={setPhotos}
        onWorking={setPhotoBusy} disabled={formBusy}
        title={market ? t('Galeria da feira') : t('Fotos dos produtos')}
        addLabel={market ? t('Adicionar fotos da feira') : t('Adicionar fotos de produtos')}
        hint={market ? t('Adicione até 10 fotos da feira.') : t('Adicione até 100 fotos e descreva cada produto junto da sua imagem.')} />
      {!market && photos.map((photo, index) => <View key={index} style={registrationStyles.product}>
        <View>
          <Image accessibilityLabel={t('Foto do produto ') + (index + 1)} source={{ uri: photoUri(photo) }} resizeMode="cover"
            style={registrationStyles.productImage} />
          <View style={registrationStyles.removePhoto}>
            <IconButton name="close" label={t('Remover foto do produto ') + (index + 1)} disabled={formBusy} onPress={() => {
              setPhotos(current => current.filter((_, at) => at !== index));
              setProductDescriptions(current => current.filter((_, at) => at !== index));
            }} />
          </View>
        </View>
        <Field label={t('Descrição do produto (opcional)')} multiline maxLength={2000} value={productDescriptions[index] ?? ''}
          onChangeText={value => setProductDescriptions(current => photos.map((_, at) => at === index ? value : current[at] ?? ''))} />
      </View>)}
    </>;
  }

  function renderSchedule() {
    const minimumDay = today(city);
    const startDay = firstDay || minimumDay;
    return <>
      <View style={circuit.row}>
        <Chip label={t('Agenda semanal')} icon="calendar-sync" selected={dateMode === 'weekly'} onPress={() => setDateMode('weekly')} />
        <Chip label={t('Datas personalizadas')} icon="calendar-plus" selected={dateMode === 'custom'} onPress={() => setDateMode('custom')} />
      </View>
      {dateMode === 'weekly' ? <>
        <DateField label={t('Primeira data')} min={minimumDay} value={firstDay} onChange={setFirstDay} />
        <DateField label={t('Última data (opcional)')} optional min={startDay} max={addDays(startDay, 365)}
          value={lastDay} onChange={setLastDay} />
        {!lastDay && <Text style={ui.small}>{t('Sem data de término. As datas dos próximos 12 meses serão geradas.')}</Text>}
        <SectionHeading>{t('Dias da semana')}</SectionHeading>
        <View style={circuit.row}>{weekDays().map((label, day) => <Chip key={day} label={label} selected={weekdays.includes(day)}
          onPress={() => setWeekdays(current => current.includes(day) ? current.filter(value => value !== day) : [...current, day])} />)}</View>
      </> : <>
        {customDays.map((day, index) => <View key={index} style={ui.field}>
          <DateField label={t('Data ') + (index + 1)} min={minimumDay} value={day}
            onChange={value => setCustomDays(current => current.map((item, at) => at === index ? value : item))} />
          {customDays.length > 1 && <Button variant="danger" onPress={() => setCustomDays(current => current.filter((_, at) => at !== index))}>
            {t('Remover data ') + (index + 1)}
          </Button>}
        </View>)}
        <Button variant="secondary" icon="calendar-plus" disabled={customDays.length >= 60} onPress={() => setCustomDays(current => [...current, ''])}>
          {t('Adicionar data')}
        </Button>
      </>}
      <SectionHeading>{t('Horários')}</SectionHeading>
      <Field icon="clock-outline" label={t('Início (HH:MM)')} value={starts} onChangeText={setStarts} maxLength={5} />
      <Field icon="clock-outline" label={t('Fim (HH:MM)')} value={ends} onChangeText={setEnds} maxLength={5} />
    </>;
  }

  function renderReview() {
    const review: Partial<Record<RegistrationStep, ReactNode>> = {
      identity: <View style={registrationStyles.identity}>
        <Avatar name={name} photo={avatar} size={62} />
        <View style={[registrationStyles.fill, ui.field]}>
          <Text style={ui.label}>{name.trim()}</Text>
          {!market && <Text style={ui.body}>{ownerName.trim()}</Text>}
          <Text style={ui.body}>{displayCircuitoPhone(phone, cityCountry(city))}</Text>
          {!!handle && <Text style={ui.body}>@{handle}</Text>}
        </View>
      </View>,
      details: <>
        {city && <Text style={ui.body}>{cityLabel(city)}</Text>}
        {market && <Text style={ui.body}>{address.trim()}</Text>}
        <CategoryTags values={profileCategories} />
        {!market && <VendorSubcategoryTags value={selectedSubcategories} />}
        {!!description.trim() && <Text style={ui.body}>{description.trim()}</Text>}
      </>,
      schedule: market ? <>
        {dateMode === 'weekly' ? <>
          <Text style={ui.label}>{t('Agenda semanal ·') + ' '}{weekDays().filter((_, day) => weekdays.includes(day)).join(', ')}</Text>
          <Text style={ui.body}>{t('A partir de') + ' '}{displayDate(firstDay)}{lastDay ? t(' até ') + displayDate(lastDay) : t(' · sem data de término')}</Text>
        </> : <>
          <Text style={ui.label}>{t('Datas personalizadas')}</Text>
          <Text style={ui.body}>{[...customDays].sort().map(displayDate).join(' · ')}</Text>
        </>}
        <Text style={ui.body}>{starts}–{ends}</Text>
      </> : null,
      photos: <>
        {heroPhotos.length || photos.length ? <>
          <Text style={ui.body}>{heroPhotos.length}{' ' + t('na capa ·') + ' '}{photos.length} {market ? t('na galeria') : t('de produtos')}</Text>
          <PhotoStrip photos={heroPhotos.slice(0, 2).concat(photos.slice(0, 4))} />
        </> : <Text style={ui.body}>{t('Sem fotos de capa ou galeria.')}</Text>}
      </>,
    };
    return registrationSteps.slice(0, -1).map(step => (
      <View key={step} style={registrationStyles.reviewSection}>
        <View style={registrationStyles.reviewHeader}>
          <Text accessibilityRole="header" style={[ui.label, registrationStyles.fill]}>{t(registrationTitles[step])}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t('Editar {0}', t(registrationTitles[step]).toLocaleLowerCase(locale()))}
            disabled={formBusy} onPress={() => goToStep(step, true)}
            style={({ pressed }) => [registrationStyles.edit, (pressed || formBusy) && ui.pressed]}>
            <Icon name="pencil-outline" size={16} /><Text style={registrationStyles.editLabel}>{t('Editar')}</Text>
          </Pressable>
        </View>
        {review[step]}
      </View>
    ));
  }

  if (!initial) {
    const review = registrationStep === 'review';
    const hasPhotos = heroPhotos.length > 0 || photos.length > 0;
    const nextLabel = review ? (market ? t('Publicar feira') : t('Publicar expositor'))
      : returnToReview ? t('Concluir edição')
      : registrationStep === 'photos' ? (hasPhotos ? t('Revisar cadastro') : t('Pular fotos'))
      : t('Continuar');
    const fields = {
      identity: renderIdentity, details: renderDetails, schedule: renderSchedule,
      photos: () => <>{renderHeroPhotos()}{renderGallery()}</>, review: renderReview,
    };

    return renderPage(<>
      <View style={registrationStyles.header}>
        <Text style={registrationStyles.stepCount} accessibilityLiveRegion="polite" aria-live="polite">
          {t('Etapa {0} de {1}', stepIndex + 1, registrationSteps.length)}
        </Text>
        <View style={registrationStyles.progress} aria-hidden>
          {registrationSteps.map((step, index) => <View key={step} style={[
            registrationStyles.segment,
            index < stepIndex && registrationStyles.completeSegment,
            index === stepIndex && registrationStyles.activeSegment,
          ]} />)}
        </View>
      </View>
      <Panel>
        <Text accessibilityRole="header" style={ui.sectionTitle}>{t(registrationTitles[registrationStep])}</Text>
        <Text style={ui.body}>{market && registrationStep === 'details'
          ? t('Informe a cidade e o endereço da feira e escolha pelo menos uma categoria.')
          : t(registrationInstructions[registrationStep])}</Text>
        {fields[registrationStep]()}
        <ErrorText>{(showValidation && validationFor(registrationStep)) || error}</ErrorText>
        <Button icon={review ? 'check' : 'arrow-right'} busy={busy} disabled={photoBusy || avatarBusy}
          onPress={review ? () => void save() : nextStep}>{nextLabel}</Button>
      </Panel>
      {foodSubcategoriesOpen && <Sheet title={t('Subcategorias de comidas e bebidas')} adjustForKeyboard
        footer={foodSubcategoryDone} onClose={closeFoodSubcategories}>
        {renderFoodSubcategories()}
      </Sheet>}
    </>, { back: { onPress: goBack, disabled: formBusy } });
  }

  const identityComplete = name.trim().length >= 2 && (market || ownerName.trim().length >= 2 && (!instagram.trim() || !!handle));
  const detailsComplete = !!normalizedPhone && !validationFor('details');
  const sectionTitles = {
    hero: t('Imagens da capa'), identity: market ? t('Perfil da feira') : t('Perfil do expositor'),
    details: market ? t('Informações e localização') : t('Informações do expositor'), products: market ? t('Galeria da feira') : t('Produtos'),
  };

  return renderPage(<>
    <Pressable accessibilityRole="button" accessibilityLabel={t('Adicionar ou editar imagens da capa')}
      onPress={() => setProfileSection('hero')} style={marketProfileStyles.hero}>
      {heroPhotos.length ? <Image source={{ uri: photoUri(heroPhotos[0]) }} resizeMode="cover" style={marketProfileStyles.heroImage} />
        : <View style={marketProfileStyles.heroPlaceholder}>
          <Icon name="image-multiple-outline" size={56} /><Text style={ui.body}>{t('Toque para adicionar sua capa')}</Text>
        </View>}
      <View style={[registrationStyles.heroAction, { backgroundColor: heroPhotos.length ? color.white : color.danger }]}>
        <Icon name={heroPhotos.length ? 'check-circle-outline' : 'camera-plus-outline'} tint={heroPhotos.length ? color.green : color.white} />
        <Text style={[ui.label, { color: heroPhotos.length ? color.ink : color.white }]}>
          {heroPhotos.length ? t('Toque para editar fotos da capa') : t('Adicionar fotos da capa')}
        </Text>
      </View>
    </Pressable>
    <View style={[marketProfileStyles.sheet, compact && ui.compactSurface]}>
      <Text style={ui.body}>{t('Use o botão de cada seção para editar.')}</Text>
      <Button variant="secondary" incomplete={!identityComplete} icon={identityComplete ? 'check-circle-outline' : 'pencil-outline'}
        onPress={() => setProfileSection('identity')}>{market ? t('Editar nome e foto da feira') : t('Editar nome, foto e Instagram')}</Button>
      <View style={registrationStyles.identity}>
        <Avatar name={name} photo={avatar} size={64} />
        <View style={registrationStyles.fill}>
          <Text style={ui.heading}>{name || profileNameLabel}</Text>
          {!!handle && <Text style={ui.body}>@{handle}</Text>}
        </View>
      </View>
      <SectionHeading>{market ? t('Informações da feira') : t('Informações do expositor')}</SectionHeading>
      <Button variant="secondary" incomplete={!detailsComplete} icon={detailsComplete ? 'check-circle-outline' : 'pencil-outline'}
        onPress={() => setProfileSection('details')}>{market ? t('Editar informações e localização') : t('Editar informações')}</Button>
      <Text style={ui.body}>{city ? cityLabel(city) : t('Cidade não informada')}</Text>
      <Text style={ui.body}>{market ? (address || t('Endereço não informado')) : (displayCircuitoPhone(phone, cityCountry(city)) || t('WhatsApp não informado'))}</Text>
      <CategoryTags values={profileCategories} />
      {!!description && <Text style={ui.body}>{description}</Text>}
      {market && !!point && <MapPicker key={point.lat + '/' + point.lng} city={city} point={point} />}
      <Button variant="secondary" incomplete={!photos.length} icon={photos.length ? 'check-circle-outline' : 'pencil-outline'}
        onPress={() => setProfileSection('products')}>{market ? t('Editar galeria da feira') : t('Editar produtos e fotos')}</Button>
      <ProfilePhotoGrid photos={photos} descriptions={market ? undefined : productDescriptions} />
      <FormActions label={t('Publicar')} busy={formBusy} error={error} onSave={() => void save()} onCancel={cancel} />
      {market && <Button variant="danger" disabled={formBusy} onPress={() => { setDeleteError(''); setConfirmDelete(true); }}>{t('Excluir esta feira')}</Button>}
    </View>
    {profileSection && <Sheet adjustForKeyboard contentKey={foodSubcategoriesOpen ? 'food' : profileSection}
      title={foodSubcategoriesOpen ? t('Subcategorias de comidas e bebidas') : sectionTitles[profileSection]}
      footer={foodSubcategoriesOpen ? foodSubcategoryDone : undefined}
      onClose={() => { if (foodSubcategoriesOpen) closeFoodSubcategories(); else if (!formBusy) setProfileSection(undefined); }}>
      {foodSubcategoriesOpen ? renderFoodSubcategories() : <>
        {profileSection === 'hero' && renderHeroPhotos()}
        {profileSection === 'identity' && renderIdentity()}
        {profileSection === 'details' && renderDetails()}
        {profileSection === 'products' && renderGallery()}
        <Button disabled={formBusy} onPress={() => setProfileSection(undefined)}>{t('Concluir')}</Button>
      </>}
    </Sheet>}
    {confirmDelete && <Sheet title={t('Excluir esta feira?')} onClose={() => { if (!busy) setConfirmDelete(false); }}>
      <Text style={ui.body}>{initial.name}{' ' + t('e seus dados serão excluídos permanentemente.')}</Text>
      <ErrorText>{deleteError}</ErrorText>
      <Button variant="danger" busy={busy} onPress={() => void deleteStore()}>{t('Confirmar exclusão da feira')}</Button>
    </Sheet>}
  </>, { back: { onPress: cancel, disabled: formBusy } });
}

const registrationStyles = StyleSheet.create({
  header: { gap: 8, paddingHorizontal: 2, paddingVertical: 4 },
  stepCount: { color: color.green, fontSize: 14, lineHeight: 19, fontWeight: '800' },
  progress: { flexDirection: 'row', gap: 6 },
  segment: { flex: 1, height: 5, borderRadius: 4, backgroundColor: color.border },
  completeSegment: { backgroundColor: '#E79172' },
  activeSegment: { backgroundColor: color.green },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  fill: { flex: 1, minWidth: 0 },
  product: { gap: 8, paddingTop: 12, borderTopWidth: 1, borderColor: color.border },
  productImage: { width: '100%', aspectRatio: 1.8, borderRadius: 12 },
  removePhoto: { position: 'absolute', right: 8, top: 8 },
  reviewSection: { gap: 8, paddingTop: 8, borderTopWidth: 1, borderColor: color.border },
  reviewHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  edit: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 44, paddingHorizontal: 8 },
  editLabel: { color: color.green, fontWeight: '700' },
  heroAction: { position: 'absolute', bottom: 44, alignSelf: 'center', borderRadius: 24, paddingHorizontal: 16,
    paddingVertical: 12, flexDirection: 'row', gap: 8 },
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

      return setError(t('Confira as datas, os dias e os horários.'));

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

    <SectionHeading>{t('Datas')}</SectionHeading>
    <DateField label={repeating ? t('Primeira data') : t('Data da feira')} min={today(market.city)} value={from} onChange={setFrom} />

    {repeating && <>

      <DateField label={t('Última data (opcional)')} min={from && from > today(market.city) ? from : today(market.city)} value={until} onChange={setUntil} />
      {!!until && <Button variant="secondary" onPress={() => setUntil('')}>{t('Sem data de término')}</Button>}
      {!until && <Text style={ui.small}>{t('Sem data de término. As datas dos próximos 12 meses serão geradas.')}</Text>}

      <SectionHeading>{t('Dias da semana')}</SectionHeading>

      <View style={circuit.row}>{weekDays().map((name, index) =>

        <Chip key={name} label={name} selected={days.includes(index)}

          onPress={() => setDays(value => value.includes(index) ? value.filter(day => day !== index) : [...value, index])} />)}</View>

      <Text style={ui.small}>{t('Datas com vagas e alterações individuais são mantidas. Edite essas datas no perfil da feira.')}</Text>

    </>}

    <SectionHeading>{t('Horários')}</SectionHeading>
    <Field icon="clock-outline" label={t('Início (HH:MM)')} value={start} onChangeText={setStart} maxLength={5} />

    <Field icon="clock-outline" label={t('Fim (HH:MM)')} value={end} onChangeText={setEnd} maxLength={5} />

    {date && (confirmCancel ? <>

      <Text style={ui.body}>{t('Cancelar esta data também cancela as participações vinculadas a ela.')}</Text>

      <Button variant="danger" busy={busy} onPress={() => void save(true)}>{t('Confirmar cancelamento')}</Button>

    </> : <Button variant="danger" onPress={() => setConfirmCancel(true)}>{t('Cancelar data da feira')}</Button>)}

    <FormActions busy={busy} error={error} onSave={() => void save()} onCancel={cancel} />

  </>;

}

export type AgendaSelection = { status?: 'roster' | 'canceled'; day?: string };

export function VendorAgenda({ revision, selection, select, listing, add }: {
  revision: number; selection: AgendaSelection; select: (selection: AgendaSelection) => void;
  listing: (marketId: string, openingId: string, day: string) => void; add: () => void;
}) {
  const { status, day } = selection;
  const load = useCallback((offset: number, signal: AbortSignal) => api.vendorAgenda(status, offset, 30, signal), [status]);
  const result = usePagedResource(load, revision);
  const eventDays = [...new Set(result.items?.map(event => event.day))].slice(0, 14);
  const selectedDay = day && eventDays.includes(day) ? day : undefined;
  const visibleEvents = selectedDay ? result.items?.filter(event => event.day === selectedDay) : result.items;
  const month = new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });

  return <>
    <NetworkState {...result} retry={result.reload} />
    {result.value?.registered === false ? <Panel>
      <Text style={ui.body}>{t('Cadastre seu primeiro negócio para participar das feiras.')}</Text>
      <Button icon="plus" onPress={add}>{t('Cadastrar expositor')}</Button>
    </Panel> : <>
      <View style={circuit.row}>
        <Chip label={t('Ativas')} selected={status === 'roster'} onPress={() => select({ status: 'roster' })} />
        <Chip label={t('Canceladas')} selected={status === 'canceled'} onPress={() => select({ status: 'canceled' })} />
        <Chip label={t('Todas')} selected={status === undefined} onPress={() => select({})} />
      </View>
      {eventDays.length > 0 && <>
        <Text style={agendaStyles.month}>{month.format(new Date((selectedDay ?? eventDays[0]) + 'T00:00:00Z'))}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={agendaStyles.dayStrip}>
          <Chip label={t('Todas as datas')} selected={!selectedDay} onPress={() => select({ status })} />
          {eventDays.map(eventDay => {
            const date = new Date(eventDay + 'T00:00:00Z');
            const week = new Intl.DateTimeFormat(locale(), { weekday: 'short', timeZone: 'UTC' }).format(date).replace('.', '');
            return <Chip key={eventDay} label={week + ' · ' + date.getUTCDate()} selected={eventDay === selectedDay}
              onPress={() => select({ status, day: eventDay })} />;
          })}
        </ScrollView>
      </>}
      <CardList>
        {visibleEvents?.map(event =>
          <Pressable key={event.id} accessibilityRole="button" onPress={() => listing(event.market_id, event.series_id, event.day)}
            style={({ pressed }) => [agendaStyles.event, pressed && ui.pressed]}>
            <View style={agendaStyles.eventIcon}><Icon name="calendar-blank-outline" size={22} tint={color.green} /></View>
            <View style={agendaStyles.eventContent}>
              <Text style={agendaStyles.eventTitle}>{event.market}</Text>
              <Text style={ui.small}>{event.vendor} · {dateAndTime(event.day, event.starts, event.ends)}</Text>
              <StatusTag warning={event.status === 'canceled' || event.canceled}>
                {event.status === 'canceled' || event.canceled ? t('Cancelada') : t('Confirmada')}
              </StatusTag>
            </View>
            <View style={agendaStyles.eventChevron}><Icon name="chevron-right" size={18} tint={color.green} /></View>
          </Pressable>)}
      </CardList>
      {visibleEvents?.length === 0 && <Text style={ui.body}>{status === 'canceled'
        ? t('Nenhuma participação cancelada.') : status === 'roster' ? t('Nenhuma participação confirmada.') : t('Nenhuma participação na agenda.')}</Text>}
      {result.more && <Button variant="secondary" busy={result.moreBusy} onPress={result.loadMore}>{t('Ver mais eventos')}</Button>}
      <ErrorText>{result.moreError}</ErrorText>
    </>}
  </>;
}

const agendaStyles = StyleSheet.create({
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

