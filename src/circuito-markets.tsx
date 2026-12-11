import type { InviteReference } from './roster-invite-links';
import { displayDate, displayDistance, getLanguage, locale, marketRadii, t, useLanguage } from './circuito-language';
import { readDevicePoint } from './circuito-location';
import type { DiscoveryLocation } from './circuito-discovery-location';
import { findAddress, reverseAddress } from './circuito-geocoding';
import { bentoRows } from './bento-grid';
import { lineupTiles, rankLineupVendors } from './circuito-lineup';
import { MarketCardPhotos } from './market-card-photos';
import { useCoverWindow, useMarketCovers } from './discovery-covers';
import { useDefaultCity } from './circuito-preferences';
import { ProfileCategoryMenuSheet, VendorSubcategoryTags } from './vendor-subcategories';
import { dfRegion, federalDistrictCityId } from './df-regions';
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';

import { BackHandler, Image, Keyboard, Platform, Pressable, ScrollView, Share, StyleSheet, Text, View, useWindowDimensions, type PressableProps } from 'react-native';

import { api, categories, errorMessage, type Category, type DateRosterListing, type Kind, type Market, type MarketDate, type Profile,

  type OpeningCategory, type ProfileDraft, type Vendor, type VendorAppearance, type VendorSubcategories, type VisitFilters } from './circuito-api';

import { CardList, categoryIcons, categoryKeys, CategoryTags, CityField, dateAndTime, DiscoveryLocationField, EntityCard, feeLabel, FormActions, NetworkState, openUrl, Panel, PhoneField, PhotoStrip, ProfileSummary,

  RatingSummary, styles as circuit, today, usePagedResource, useResource, type RenderPage } from './circuito-ui';

import { addCalendarMonths, DateField } from './calendar';
import { MarketScheduleFields, MarketScheduleSummary, marketScheduleDraft, marketScheduleError, marketScheduleInput,
  type MarketScheduleDraft } from './market-schedule-form';

import { MapPicker } from './map';

import { cityCountry, cityLabel, displayCircuitoPhone, instagramUrl, normalizeInstagram, normalizeCircuitoPhone, photoUri, type City, type Point, mapsUrl } from './model';

import { chooseAvatar, chooseReviewPhoto, PhotoField, ReviewPhoto } from './photos';
import { ProfileAlbum, ProfilePhotoGrid } from './profile-photos';
import { clearRegistrationDraft, loadRegistrationDraft, saveRegistrationDraft, saveRegistrationPhotos,
  type RegistrationDraft, type RegistrationPhotos, type RegistrationStep } from './registration-draft';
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

export function Explore({ open, filters, change, location, revision, renderPage }: {

  open: OpenEntity; filters: VisitFilters; change: (update: (current: VisitFilters) => VisitFilters) => void;

  location: DiscoveryLocation; revision: number; renderPage: RenderPage;

}) {

  const [view, setView] = useState<'list' | 'map'>('list');
  const { width: screenWidth } = useWindowDimensions();

  const [filtering, setFiltering] = useState(false);
  const [selectedMarketId, setSelectedMarketId] = useState<string>();
  const [coverWindow, setCoverWindow] = useState<{ key: string; ids: string }>();

  const refreshRevision = revision + location.refreshRevision;
  const key = JSON.stringify(filters) + '/' + refreshRevision;
  const updateCoverWindow = useCallback((ids: string) => setCoverWindow({ key, ids }), [key]);

  const load = useCallback(async (offset: number, signal: AbortSignal) => {
    const items = await api.markets(filters, offset, signal);
    return { items, more: items.length === 30 };
  }, [filters]);
  const result = usePagedResource(load, refreshRevision, !location.waitingForLocation);
  const markets = result.items ?? [];
  const selectedMap = markets.find(market => market.id === selectedMarketId);
  const coverIds = view === 'map' ? (selectedMap?.cover_deferred ? selectedMap.id : '')
    : result.items && coverWindow?.key === key ? coverWindow.ids : '';
  const { covers, error: coverError, retry: retryCovers } = useMarketCovers(coverIds, revision);

  const centerCity = filters.city ?? markets[0]?.city;
  const inDf = filters.city?.id === federalDistrictCityId && !filters.point;
  const region = inDf ? dfRegion(filters.city?.dfRegionId) : undefined;
  const centerPoint = filters.point ?? region?.point ?? null;
  const showDistance = !inDf || !!region;
  const nextRadius = showDistance && (filters.point || filters.city)
    ? marketRadii().find(radius => radius > filters.radius) : undefined;
  const hasFilters = !!filters.day || !!filters.categories?.length;

  const markers = useMemo(() => (result.items ?? []).flatMap(market => market.pin_lat != null && market.pin_lng != null ? [{
    id: market.id, name: market.name, point: { lat: market.pin_lat, lng: market.pin_lng }, onPress: () => setSelectedMarketId(market.id),
  }] : []), [result.items]);

  return renderPage(<>

    <Panel>

      <View style={brandStyles.exploreBrandRow}>
      <View style={[brandStyles.hero, { flex: 1, minWidth: 0 }]}>
        <View style={brandStyles.eyebrow}><Icon name="map-marker-radius-outline" size={16} tint={color.green} /><Text style={brandStyles.eyebrowText}>{t('DESCUBRA PERTO DE VOCÊ')}</Text></View>
        <Text style={ui.body}>{t('Encontre feiras, sabores e experiências na sua região.')}</Text>
      </View>
      <Image source={require('../assets/comabem-artwork.png')} resizeMode="contain" accessibilityLabel="ComaBem"
        style={{ width: screenWidth < 600 ? 76 : 136, height: screenWidth < 600 ? 110 : 154, flexShrink: 0 }} />
      </View>

      <DiscoveryLocationField location={location} />

    </Panel>

    <View style={circuit.row}>

      <Chip label={t('Lista')} icon="format-list-bulleted" selected={view === 'list'} onPress={() => setView('list')} />

      <Chip label={t('Mapa')} icon="map-outline" selected={view === 'map'} onPress={() => setView('map')} />

    </View>

    <ExploreFilters filters={filters} change={change} showDistance={showDistance}
      expanded={filtering} toggle={() => setFiltering(value => !value)} />

    <NetworkState {...result} retry={result.reload} />

    {!location.waitingForLocation && !result.loading && !result.error && markets.length === 0 && <>
      <Empty title={t('Nenhuma feira encontrada')} body={t(nextRadius
        ? 'Aumente a distância ou escolha outra localização.'
        : inDf ? 'Escolha outra região, data ou categoria.' : 'Escolha outra cidade, data ou categoria.')} />
      {nextRadius && <Button variant="secondary" onPress={() => change(current => ({ ...current, radius: nextRadius }))}>
        {t('Aumentar distância para {0}', displayDistance(nextRadius, 0))}
      </Button>}
      {hasFilters && <Button variant="secondary" onPress={() => change(current => ({ ...current, day: '', categories: [] }))}>
        {t('Limpar data e categorias')}
      </Button>}
    </>}

    {view === 'map' && (centerCity || filters.point) && <MapPicker
      key={key + '/' + markers.map(marker => marker.id).join(',')} city={centerCity} point={centerPoint} markers={markers} />}

    <NetworkState loading={false} error={coverError} retry={retryCovers} />


    {view === 'map' && markets.length > 0 && markers.length === 0 && <Text style={ui.body}>{t('As feiras encontradas ainda não têm pontos no mapa.')}</Text>}

    {view === 'list' && markets.length > 0 && <DiscoveryMarketList key={key} markets={markets} covers={covers}
      revision={revision} open={open} onCoverWindowChange={updateCoverWindow} />}

    {result.more && <Button variant="secondary" busy={result.moreBusy} onPress={result.loadMore}>{t('Ver mais feiras')}</Button>}

    <ErrorText>{result.moreError}</ErrorText>

  </>, {
    floatingAction: view === 'map' && selectedMap ? <View style={{ width: Math.min(screenWidth - 24, 440) }}>
      <EntityCard item={{ ...selectedMap, cover: covers.get(selectedMap.id) ?? selectedMap.cover }}
        label={t('Ver feira {0}', selectedMap.name)}
        subtitle={selectedMap.next_day ? dateAndTime(selectedMap.next_day, selectedMap.starts ?? '', selectedMap.ends ?? '') : undefined}
        onPress={() => open('market', selectedMap.id)} />
    </View> : undefined,
  });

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
  const distanceOptions = [...new Set([...marketRadii(), filters.radius])].sort((a, b) => a - b);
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
      <DateField label={t('Data da feira')} value={filters.day ?? ''} min={today(filters.city, !!filters.point)} optional selectImmediately
        onChange={day => change(current => ({ ...current, day }))} />
      {showDistance && <>
        <Text style={ui.label}>{t('Distância máxima')}</Text>
        <View style={circuit.row}>{distanceOptions.map(radius => <Chip key={radius} label={displayDistance(radius, 0)}
          selected={filters.radius === radius} onPress={() => change(current => current.radius === radius ? current : { ...current, radius })} />)}
        </View>
      </>}
    </Panel>}
  </>;
}

export function MyBusinesses({ revision, configure, add }: { revision: number; configure: (id: string) => void; add: () => void }) {
  const result = useResource(api.mine, revision);
  return <>
    <NetworkState {...result} retry={result.reload} />
    {result.value && <>
      {result.value.vendors.length === 0 && <Text style={ui.body}>{t('Cadastre um negócio para se inscrever nas feiras.')}</Text>}
      <CardList>
        {result.value.vendors.map(vendor => <Panel key={vendor.id}>
          <ProfileSummary item={vendor} />
          <Text style={ui.small}>{t(vendor.published ? 'Disponível' : vendor.review_ticket ? 'Em análise' :
            vendor.review_rejected ? 'Ajustes necessários' : 'Rascunho')}</Text>
          <Button variant="soft" icon="tune-variant" onPress={() => configure(vendor.id)}>{t('Configurar')}</Button>
        </Panel>)}
      </CardList>
      <Button icon="plus" onPress={add}>{t('Cadastrar expositor')}</Button>
    </>}
  </>;
}

export function VendorConfiguration({ id, revision, view, edit, deleted }: {
  id: string; revision: number; view: () => void; edit: () => void; deleted: () => void;
}) {
  const load = useCallback((signal: AbortSignal) => api.vendorPage(id, signal), [id]);
  const result = useResource(load, revision);
  const vendor = result.value;

  return <>
    <NetworkState {...result} retry={result.reload} />
    {vendor?.owned ? <>
      <Panel><ProfileSummary item={vendor} nameAsHeading /></Panel>
      <PublicationStatus profile={vendor} />
      <Panel>
        <Button variant="secondary" icon="storefront-outline" onPress={view}>{t('Ver perfil do expositor')}</Button>
        <Button variant="secondary" icon="pencil-outline" onPress={edit}>{t('Editar perfil')}</Button>
      </Panel>
      <DeleteProfileAction kind="vendor" profile={vendor} deleted={deleted} />
    </> : !result.loading && !result.error &&
      <Empty title={t('Perfil indisponível')} body={t('Este cadastro não está disponível.')} />}
  </>;
}

export function MyMarkets({ revision, manage, add, prominentManage = false }: {
  revision: number; manage: (id: string) => void; add: () => void; prominentManage?: boolean;
}) {
  const result = useResource(api.mine, revision);

  return <>
    <NetworkState {...result} retry={result.reload} />
    {result.value && <>
      {result.value.markets.length === 0 &&
        <Empty title={t('Nenhuma feira cadastrada')} body={t('Cadastre uma feira para publicar datas e receber expositores.')} />}
      <CardList>
        {result.value.markets.map(market => <Panel key={market.id}>
          <ProfileSummary item={market} />
          <PublicationStatus profile={market} />
          <Button variant={prominentManage ? 'soft' : 'secondary'} icon={prominentManage ? 'tune-variant' : undefined}
            style={!prominentManage && marketManagementStyles.cardButton}
            onPress={() => manage(market.id)}>{t('Gerenciar')}</Button>
        </Panel>)}
      </CardList>
      <Button icon="plus" onPress={add}>{t('Cadastrar feira')}</Button>
    </>}
  </>;
}

const marketManagementStyles = StyleSheet.create({
  cardButton: { alignSelf: 'flex-start', minHeight: 44 },
});

export type ManageMarket = (action: 'schedule' | 'date' | 'opening', market: Market, date?: MarketDate, specificDateOnly?: boolean, category?: OpeningCategory) => void;
export type RosterFilter = { status: DateRosterListing['status']; category?: OpeningCategory };
export type RosterSection = 'overview' | 'summary' | 'dates' | 'exhibitors';
type OpenRosterSection = (section: Exclude<RosterSection, 'overview'>, pendingDay?: string) => void;
type RosterDetails = { filter: RosterFilter; changeFilter: (filter: RosterFilter) => void };

function useMarketLineup(dateId: string | undefined, revision: number) {
  const load = useCallback((offset: number, signal: AbortSignal) => dateId ? api.marketLineup(dateId, offset, signal) :
    Promise.resolve({ items: [], more: false }), [dateId]);
  return usePagedResource(load, revision);
}

export function EntityDetail({ kind, id, signedIn, revision, login, open, edit, manage, showParticipations, showListing, showRoster, marketDeleted, roster, rosterTools, createRosterOpening, initialDateId, initialTab, vendorMode = false, adminMode = false, changed, renderPage }: {

  initialDateId?: string; initialTab?: 'dates' | 'reviews';
  kind: Kind; id: string; signedIn: boolean; revision: number; login?: () => void; vendorMode?: boolean;

  open: OpenEntity; edit: (item: Profile) => void; manage: ManageMarket;

  showParticipations: (id: string, section: 'openings' | 'entries') => void;

  showRoster: (id: string, dateId?: string, filter?: RosterFilter) => void;
  marketDeleted: () => void;
  roster?: { section: RosterSection; dateId?: string; day?: string; chooseDate: (dateId: string) => void;
    openSection: OpenRosterSection; details?: RosterDetails };
  rosterTools?: (market: Market, date: MarketDate | undefined, dates: MarketDate[]) => ReactNode;
  createRosterOpening: (market: Market, date: MarketDate, dates: MarketDate[], category: OpeningCategory) => void;
  changed: () => void;
  renderPage: RenderPage;

  showListing: (marketId: string, openingId: string, day: string) => void;

  adminMode?: boolean;

}) {

  const compact = useCompactLayout();
  const managing = !!roster;
  const managementOverview = roster?.section === 'overview';
  const load = useCallback((signal: AbortSignal) => {
    if (managing) {
      if (!adminMode) return Promise.resolve(null);
      return managementOverview ? api.marketPage(id, signal, true) : api.marketManagement(id, signal);
    }
    return kind === 'market' ? api.marketPage(id, signal) : api.vendorPage(id, signal);
  }, [id, kind, managing, managementOverview, adminMode]);

  const result = useResource<Market | Vendor | null>(load, revision);

  const [chosen, setChosen] = useState(initialDateId);

  const [showAllDates, setShowAllDates] = useState(false);
  const [showLaterDates, setShowLaterDates] = useState(false);
  const [marketTab, setMarketTab] = useState<ProfileTab>(initialTab ?? 'info');
  const profileTabsId = useId();
  const [showAllAppearances, setShowAllAppearances] = useState(false);

  const [removing, setRemoving] = useState<{ date: string; vendor: string; category: OpeningCategory }>();

  const [removeBusy, setRemoveBusy] = useState(false);

  const [removeError, setRemoveError] = useState('');
  const [replacement, setReplacement] = useState<{ date: MarketDate; category: OpeningCategory }>();

  const [canceledAppearance, setCanceledAppearance] = useState('');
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
  const datesThrough = market?.dates_through ?? addCalendarMonths(today(market?.city), 3);
  const upcomingDates = dates.filter(item => item.day <= datesThrough);
  const laterDates = dates.filter(item => item.day > datesThrough);
  const dateId = roster ? roster.dateId : chosen;
  const date = dates.find(item => item.id === dateId || item.day === roster?.day) ??
    (roster ? upcomingDates.find(item => !item.canceled) : undefined) ?? upcomingDates[0];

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

  const firstDates = showAllDates ? upcomingDates : upcomingDates.slice(0, 4);

  const visibleDates = date && !firstDates.includes(date) && !(showLaterDates && laterDates.includes(date))
    ? [...(showAllDates ? firstDates : firstDates.slice(0, 3)), date] : firstDates;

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
    if (roster.section === 'overview') return renderPage(
      <MarketManagementMenu market={market} revision={revision} openSection={roster.openSection}
        view={() => open('market', market.id)} edit={() => edit(market)} deleted={marketDeleted} />);
    if (roster.section === 'summary') return renderPage(
      <MarketSummary market={market} initialDateId={roster.dateId} revision={revision} />);
    if (roster.section === 'dates') return renderPage(<>
      <Text accessibilityRole="header" style={ui.sectionTitle}>{market.name}</Text>
      <Button variant="secondary" style={rosterStyles.menuButton} icon="calendar-sync"
        onPress={() => manage('schedule', market)}>{t('Configurar agenda')}</Button>
      <Button variant="secondary" style={rosterStyles.menuButton} icon="calendar-plus"
        onPress={() => manage('date', market)}>{t('Adicionar data')}</Button>
      {dates.length > 0 && <Panel>
        <RosterDatePicker dates={dates} through={datesThrough} date={date} chooseDate={roster.chooseDate} />
        {date && (date.canceled ? <StatusTag warning>{t('Data cancelada')}</StatusTag> :
          <Button variant="secondary" style={rosterStyles.menuButton} icon="calendar-edit"
            onPress={() => manage('date', market, date)}>{t('Editar data')}</Button>)}
      </Panel>}
      {!date && <Text style={ui.body}>{market.schedule && market.schedule.first_day > datesThrough
        ? t('A agenda começa em {0}.', displayDate(market.schedule.first_day))
        : t('Nenhuma data agendada para os próximos 3 meses.')}</Text>}
    </>);
    return renderPage(<>
      <Text style={ui.label}>{market.name}</Text>
      {dates.length > 0 && <RosterDatePicker dates={dates} through={datesThrough} date={date} chooseDate={roster.chooseDate} />}
      {!roster.details && rosterTools?.(market, date, dates)}
      {date ? <>
        {date.canceled && <StatusTag warning>{t('Data cancelada')}</StatusTag>}
        {!date.canceled && date.ended && <StatusTag>{t('Data encerrada')}</StatusTag>}
        <DateRoster date={date} city={market.city} revision={revision} details={roster.details}
          show={filter => showRoster(market.id, date.id, filter)}
          create={category => createRosterOpening(market, date, dates, category)}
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
    {profile.published && (market || (profile.can_share ?? !!vendor?.appearances?.length)) && <View
      style={[marketProfileStyles.heroShare, compact && marketProfileStyles.compactHeroShare]}>
      <IconButton name="share-variant-outline" label={t('Compartilhar')} onPress={() => void Share.share({
        title: profile.name,
        message: `${profile.name} — ${profile.city.name}, ${profile.city.state}\n${profileShareLink(kind, profile.id)}`,
      }).catch(() => undefined)} />
    </View>}
    {heroIndex !== undefined && <ProfileAlbum kind={kind} id={id} album="hero" revision={revision}
      viewer={{ index: heroIndex, close: () => setHeroIndex(undefined) }} />}
  </View>;

  if (market) {
    const showOpenings = !profile.owned && signedIn && vendorMode && market.can_view_openings;
    const primaryActions = <View style={marketProfileStyles.quickActions}>
        {showOpenings && <Button icon="bullhorn-outline"
          onPress={() => showParticipations(market.id, 'openings')}>{t('Ver Vagas')}</Button>}
        <Button variant={profile.owned || showOpenings ? 'secondary' : 'primary'} icon="directions"
          onPress={() => openUrl(mapsUrl({ cityId: market.city.id, address: market.address, point: marketPoint(market) }, [market.city]))}>{t('Como chegar')}</Button>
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
        <Button variant="secondary" icon="calendar-sync" onPress={() => manage('schedule', market)}>{t('Configurar agenda')}</Button>
        <Button variant="secondary" icon="calendar-plus" onPress={() => manage('date', market)}>{t('Adicionar data')}</Button>
      </View>}
      <View style={circuit.row}>{visibleDates.map(item => <Chip key={item.id} selected={item.id === date?.id}
        label={dateAndTime(item.day, item.starts, item.ends) + (item.canceled ? t(' · Cancelada') : '')} onPress={() => setChosen(item.id)} />)}</View>
      {upcomingDates.length > 4 && <Button variant="secondary" onPress={() => setShowAllDates(value => !value)}>
        {showAllDates ? t('Ver menos datas') : t('Ver mais datas')}
      </Button>}
      {laterDates.length > 0 && <Button variant="secondary" onPress={() => setShowLaterDates(value => !value)}>
        {showLaterDates ? t('Ocultar datas posteriores') : t('Datas posteriores')}
      </Button>}
      {showLaterDates && <View style={circuit.row}>{laterDates.map(item => <Chip key={item.id} selected={item.id === date?.id}
        label={dateAndTime(item.day, item.starts, item.ends) + (item.canceled ? t(' · Cancelada') : '')} onPress={() => setChosen(item.id)} />)}</View>}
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
        {primaryActions}
        <ProfileTabBar id={profileTabsId} tabs={tabs} selected={marketTab} select={setMarketTab} />
        <View role="tabpanel" nativeID={profileTabsId + '-panel'} aria-labelledby={profileTabsId + '-' + marketTab}
          style={marketProfileStyles.tabContent}>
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
      {profile.owned && profile.published && !(profile.can_share ?? !!vendor.appearances?.length) && <Text style={ui.small}>
        {t('Seu link público estará disponível após a confirmação de uma participação em feira.')}
      </Text>}
      {vendor.instagram && signedIn && <Button variant="secondary" social="instagram" onPress={() => openUrl(instagramUrl(vendor.instagram!))}>@{vendor.instagram}</Button>}
      <ProfileTabBar id={profileTabsId} selected={marketTab} select={setMarketTab}
        tabs={[{ id: 'info', label: t('Informações') }, { id: 'dates', label: t('Agenda') },
          { id: 'gallery', label: t('Galeria') }, { id: 'reviews', label: t('Avaliações') }]} />
      <View role="tabpanel" nativeID={profileTabsId + '-panel'} aria-labelledby={profileTabsId + '-' + marketTab}
        style={marketProfileStyles.tabContent}>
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

type ProfileTab = 'info' | 'about' | 'dates' | 'gallery' | 'reviews';

function ProfileTabBar({ id, tabs, selected, select }: {
  id: string; tabs: readonly { id: ProfileTab; label: string }[];
  selected: ProfileTab; select: (tab: ProfileTab) => void;
}) {
  function moveFocus(event: Parameters<NonNullable<PressableProps['onKeyDown']>>[0], index: number) {
    let next: number;
    switch ((event as unknown as Pick<KeyboardEvent, 'key'>).key) {
      case 'ArrowLeft': next = (index + tabs.length - 1) % tabs.length; break;
      case 'ArrowRight': next = (index + 1) % tabs.length; break;
      case 'Home': next = 0; break;
      case 'End': next = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const tab = tabs[next].id;
    select(tab);
    document.getElementById(id + '-' + tab)?.focus();
  }

  return <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist"
    accessibilityLabel={t('Abas do perfil')} contentContainerStyle={marketProfileStyles.tabs}>
    {tabs.map((tab, index) => {
      const active = selected === tab.id;
      const keyboard = Platform.OS === 'web' ? { onKeyDown: (event: Parameters<NonNullable<PressableProps['onKeyDown']>>[0]) => moveFocus(event, index) } : {};
      return <Pressable key={tab.id} nativeID={id + '-' + tab.id} accessibilityRole="tab" aria-selected={active}
        aria-controls={id + '-panel'} tabIndex={active ? 0 : -1} {...keyboard} onPress={() => select(tab.id)}
        style={[marketProfileStyles.tab, active && marketProfileStyles.tabActive]}>
        <Text style={[marketProfileStyles.tabText, active && marketProfileStyles.tabTextActive]}>{tab.label}</Text>
      </Pressable>;
    })}
  </ScrollView>;
}

const marketProfileStyles = StyleSheet.create({
  hero: { height: 320, overflow: 'hidden', backgroundColor: color.light, position: 'relative' },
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

function RosterDatePicker({ dates, through, date, chooseDate, showEnded = false }: {
  dates: MarketDate[]; through: string; date?: MarketDate; chooseDate: (id: string) => void; showEnded?: boolean;
}) {
  const [choosing, setChoosing] = useState(false);
  const [showLater, setShowLater] = useState(false);
  const [showPast, setShowPast] = useState(false);
  const upcoming = dates.filter(item => item.day <= through && !(showEnded && item.ended));
  const later = dates.filter(item => item.day > through);
  const past = showEnded ? dates.filter(item => item.ended) : [];
  const label = (item: MarketDate) => dateAndTime(item.day, item.starts, item.ends) +
    (item.canceled ? t(' · Cancelada') : showEnded && item.ended ? ' · ' + t('Data encerrada') : '');
  const option = (item: MarketDate) => <Button key={item.id}
    variant={item.id === date?.id ? 'primary' : item.canceled ? 'danger' : 'secondary'}
    onPress={() => { chooseDate(item.id); setChoosing(false); }}>{label(item)}</Button>;
  return <>
    <Text style={ui.label}>{t('Data da feira')}</Text>
    <PickerField icon="calendar-blank-outline" value={date ? label(date) : t('Escolher data da feira')}
      expanded={choosing} onPress={() => { setShowLater(false); setShowPast(false); setChoosing(true); }} />
    {choosing && <Sheet title={t('Escolher data da feira')} onClose={() => setChoosing(false)}>
      {upcoming.map(option)}
      {later.length > 0 && <Button variant="secondary" onPress={() => setShowLater(value => !value)}>
        {showLater ? t('Ocultar datas posteriores') : t('Datas posteriores')}
      </Button>}
      {showLater && later.map(option)}
      {past.length > 0 && <Button variant="secondary" onPress={() => setShowPast(value => !value)}>
        {showPast ? t('Ocultar datas anteriores') : t('Datas anteriores')}
      </Button>}
      {showPast && past.map(option)}
    </Sheet>}
  </>;
}

function MarketManagementMenu({ market, revision, openSection, view, edit, deleted }: {
  market: Market; revision: number; openSection: OpenRosterSection; view: () => void; edit: () => void; deleted: () => void;
}) {
  const applications = useResource(loadOrganizerPending, revision);
  const pending = applications.value?.find(row => row.market_id === market.id);

  return <>
    <Panel>
      <ProfileSummary item={{ ...market, cover: market.cover ?? market.hero_photos?.[0] ?? null }} nameAsHeading />
    </Panel>
    <PublicationStatus profile={market} />
    <Panel>
      <Button variant="secondary" icon="calendar-month-outline"
        onPress={() => openSection('dates')}>{t('Gerenciar datas')}</Button>
      <Button variant="secondary" icon="account-group-outline"
        onPress={() => openSection('exhibitors')}>{t('Administrar expositores')}</Button>
      <Button variant="secondary" icon="storefront-outline" onPress={view}>{t('Ver perfil da feira')}</Button>
      <Button variant="secondary" icon="chart-box-outline"
        onPress={() => openSection('summary')}>{t('Resumo')}</Button>
      <Button variant="secondary" icon="pencil-outline" onPress={edit}>{t('Editar perfil')}</Button>
      {pending && <>
        <Text style={ui.small}>{t('Aprovações de') + ' '}{displayDate(pending.day)}</Text>
        <Button onPress={() => openSection('exhibitors', pending.day)}>
          {pending.count === 1 ? t('1 pendente') : pending.count + t(' pendentes')}
        </Button>
      </>}
    </Panel>
    <NetworkState {...applications} retry={applications.reload} />
    <DeleteProfileAction kind="market" profile={market} deleted={deleted} />
  </>;
}

function DeleteProfileAction({ kind, profile, deleted }: {
  kind: Kind; profile: Pick<Profile, 'id' | 'name'>; deleted: () => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const market = kind === 'market';

  async function confirm() {
    if (deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await (market ? api.deleteMarket(profile.id) : api.deleteVendor(profile.id));
      setConfirmDelete(false);
      deleted();
    } catch (failure) { setDeleteError(errorMessage(failure)); }
    finally { setDeleting(false); }
  }

  return <>
    <Button variant="danger" icon="delete-outline" onPress={() => { setDeleteError(''); setConfirmDelete(true); }}>
      {t(market ? 'Excluir esta feira' : 'Excluir expositor')}
    </Button>
    {confirmDelete && <Sheet title={t(market ? 'Excluir esta feira?' : 'Excluir este expositor?')}
      onClose={() => { if (!deleting) setConfirmDelete(false); }}>
      <Text style={ui.body}>{profile.name}{' ' + t('e seus dados serão excluídos permanentemente.')}</Text>
      <ErrorText>{deleteError}</ErrorText>
      <Button variant="danger" busy={deleting} onPress={() => void confirm()}>
        {t(market ? 'Confirmar exclusão da feira' : 'Confirmar exclusão do expositor')}
      </Button>
    </Sheet>}
  </>;
}

function MarketSummary({ market, initialDateId, revision }: { market: Market; initialDateId?: string; revision: number }) {
  const [selectedId, setSelectedId] = useState(initialDateId);
  const loadDates = useCallback((signal: AbortSignal) => api.marketSummaryDates(market.id, signal), [market.id]);
  const datesResult = useResource(loadDates, revision);
  const dates = datesResult.value ?? [];
  const through = market.dates_through ?? addCalendarMonths(today(market.city), 3);
  const date = dates.find(item => item.id === selectedId) ?? dates.find(item => !item.ended && item.day <= through);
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
    {dates.length > 0 ? <RosterDatePicker dates={dates} through={through} date={date} chooseDate={setSelectedId} showEnded /> :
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

const rosterStatusGroups = [
  { status: 'open', label: 'Anúncios abertos', icon: 'bullhorn-outline', ink: color.green, surface: color.light },
  { status: 'applied', label: 'Aprovações pendentes', icon: 'clock-outline', ink: color.goldInk, surface: color.goldSurface },
  { status: 'confirmed', label: 'Confirmados', icon: 'account-check-outline', ink: '#137A42', surface: '#E7F6ED' },
  { status: 'canceled', label: 'Canceladas', icon: 'close-circle-outline', ink: color.danger, surface: color.dangerSurface },
] as const;

function RosterCategorySummary({ category, listings, expanded, toggle, children }: {
  category: OpeningCategory; listings: DateRosterListing[]; expanded: boolean; toggle: () => void; children?: ReactNode;
}) {
  const open = new Set(listings.filter(item => item.status === 'open').map(item => item.opening_id)).size;
  const summaries = rosterStatusGroups.map(group => ({ ...group,
    count: group.status === 'open' ? open : listings.filter(item => item.status === group.status).length,
  })).filter(group => group.count > 0);
  const label = rosterCategoryLabel(category);
  return <View style={rosterStyles.categorySummary}>
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded }} aria-expanded={expanded}
      onPress={toggle} style={({ pressed }) => [rosterStyles.categorySummaryHeader, pressed && ui.pressed]}>
      <View style={rosterStyles.categoryIcon}>
        <Icon name={category === 'any' ? 'shape-outline' : categoryIcons[category]} size={22} />
      </View>
      <View style={rosterStyles.categorySummaryTitle}>
        <Text style={ui.label}>{label}</Text>
        {summaries.length > 0 && <View style={rosterStyles.statusSummaries}>
          {summaries.map(group => <View key={group.status}
            style={[rosterStyles.statusSummary, { backgroundColor: group.surface }]}>
            <Icon name={group.icon} size={14} tint={group.ink} />
            <Text style={[rosterStyles.statusSummaryText, { color: group.ink }]}>{group.count} · {t(group.label)}</Text>
          </View>)}
        </View>}
      </View>
      <Icon name={expanded ? 'chevron-up' : 'chevron-down'} />
    </Pressable>
    {expanded && <View style={rosterStyles.expandedCategory}>{children}</View>}
  </View>;
}

function RosterCategoryDetails({ listings, city, show, openListing }: {
  listings: DateRosterListing[]; city: City; show: (status: DateRosterListing['status']) => void;
  openListing: (id: string) => void;
}) {
  return <>{rosterStatusGroups.map(group => {
    const items = listings.filter(item => item.status === group.status);
    if (!items.length) return null;
    return <View key={group.status} style={rosterStyles.rosterGroup}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Ver {0} · {1}', t(group.label), items.length)}
        onPress={() => show(group.status)} style={({ pressed }) => [rosterStyles.rosterGroupHeader,
          { backgroundColor: group.surface, borderLeftColor: group.ink }, pressed && ui.pressed]}>
        <Icon name={group.icon} tint={group.ink} size={20} />
        <Text style={[ui.label, rosterStyles.categorySummaryTitle, { color: group.ink }]}>{t(group.label)}</Text>
        <Text style={[rosterStyles.countValue, { color: group.ink }]}>{items.length}</Text>
        <Icon name="chevron-right" tint={group.ink} size={20} />
      </Pressable>
      {items.slice(0, 3).map(item => <Pressable key={item.id} accessibilityRole="button"
        onPress={() => group.status === 'open' && !item.invite_only ? openListing(item.opening_id) : show(group.status)}
        style={({ pressed }) => [rosterStyles.rosterPreview, pressed && ui.pressed]}>
        {item.vendor && <Avatar photo={item.vendor.cover} name={item.vendor.name} size={36} />}
        <View style={rosterStyles.rosterPreviewText}>
          <Text style={ui.label} numberOfLines={2}>{item.vendor?.name ?? item.title ?? t(item.label)}</Text>
          {item.vendor && !!item.title && <Text style={ui.small} numberOfLines={1}>{item.invite_only ? t('Convite particular') : item.title}</Text>}
          <Text style={ui.small}>{feeLabel(item.fee_cents, item.fee_frequency, city)}</Text>
          {!!item.note && <Text style={ui.small} numberOfLines={2}>{item.note}</Text>}
          {group.status === 'open' && <PendingApprovalTag count={item.pending_approvals} />}
        </View>
        <Icon name="chevron-right" size={18} tint={color.muted} />
      </Pressable>)}
      {items.length > 3 && <Button variant="secondary" onPress={() => show(group.status)}>{t('Ver todos ({0})', items.length)}</Button>}
    </View>;
  })}</>;
}

function DateRoster({ date, city, revision, details, create, show, renderVendor, openListing, renderApprovals }: {
  date: MarketDate; city: City; revision: number; details?: RosterDetails;
  create: (category: OpeningCategory) => void; show: (filter: RosterFilter) => void;
  renderVendor: (vendor: Profile, listing: DateRosterListing) => ReactNode; openListing: (id: string) => void;
  renderApprovals: (category?: OpeningCategory) => ReactNode;
}) {
  const [choosingCategory, setChoosingCategory] = useState(false);
  const [expanded, setExpanded] = useState<{ date: string; category: OpeningCategory }>();
  const expandedCategory = expanded?.date === date.id ? expanded.category : undefined;
  const approvals = details?.filter.status === 'applied';
  const overview = !details;
  const load = useCallback((signal: AbortSignal) => approvals ? Promise.resolve([]) : api.dateRoster(date.id, signal, overview),
    [date.id, approvals, overview]);
  const result = useResource(load, revision);
  const loadExpanded = useCallback((signal: AbortSignal) => api.dateRoster(date.id, signal), [date.id]);
  const expandedResult = useResource(loadExpanded, revision, overview && expandedCategory !== undefined);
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
      <View style={rosterStyles.categorySummaries}>{summaryCategories.map(category =>
        <RosterCategorySummary key={category} category={category} listings={listings.filter(item => item.category === category)}
          expanded={expandedCategory === category} toggle={() => setExpanded(expandedCategory === category ? undefined : { date: date.id, category })}>
          <Button variant="soft" icon="plus" disabled={date.canceled || !!date.ended} onPress={() => create(category)}>{t('Criar anúncio')}</Button>
          <NetworkState {...expandedResult} retry={expandedResult.reload} />
          {expandedResult.value && <RosterCategoryDetails listings={expandedResult.value.filter(item => item.category === category)} city={city}
            show={status => show({ category, status })} openListing={openListing} />}
        </RosterCategorySummary>
      )}</View>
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
          {!item.invite_only && <Button variant="secondary" onPress={() => openListing(item.opening_id)}>{t('Ver vaga')}</Button>}
        </Panel>)}
      </CardList>
    </>}
  </>;
}

const rosterStyles = StyleSheet.create({
  menuButton: { justifyContent: 'flex-start' },
  summaryMetrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  summaryMetric: { flexBasis: '46%', flexGrow: 1, gap: 4, padding: 14, borderRadius: 16,
    backgroundColor: color.white, borderWidth: 1, borderColor: color.border },
  summaryVendor: { borderTopWidth: 1, borderTopColor: color.border, paddingTop: 12, gap: 4 },
  category: { borderTopWidth: 1, borderTopColor: color.border, paddingTop: 16, gap: 8 },
  filters: { gap: 8, marginTop: 4 },
  categorySummaries: { gap: 8 },
  categorySummary: { borderRadius: 16, backgroundColor: color.white, borderWidth: 1, borderColor: color.border, overflow: 'hidden' },
  categorySummaryHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 76, padding: 12 },
  categorySummaryTitle: { flex: 1, minWidth: 0, gap: 3 },
  categoryIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: color.light },
  statusSummaries: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 3 },
  statusSummary: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%', paddingHorizontal: 7, paddingVertical: 4, borderRadius: 8 },
  statusSummaryText: { fontSize: 12, fontWeight: '700', flexShrink: 1 },
  expandedCategory: { borderTopWidth: 1, borderTopColor: color.border, padding: 12, gap: 12 },
  rosterGroup: { gap: 6 },
  rosterGroupHeader: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 8,
    paddingHorizontal: 10, paddingVertical: 8, borderRadius: 12, borderLeftWidth: 4 },
  rosterPreview: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 8,
    backgroundColor: color.surface, padding: 10, borderRadius: 12 },
  rosterPreviewText: { flex: 1, minWidth: 0, gap: 3 },
  countValue: { fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums'], backgroundColor: color.white,
    minWidth: 28, textAlign: 'center', paddingHorizontal: 7, paddingVertical: 4, borderRadius: 10, overflow: 'hidden' },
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
  const [photo, setPhoto] = useState<string | null>(null);
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const [reportedReviews, setReportedReviews] = useState<string[]>([]);
  const [reportReviewId, setReportReviewId] = useState<string>();
  const loadComments = useCallback((offset: number, signal: AbortSignal) =>
    api.reviewComments(kind, profile.id, offset, signal), [kind, profile.id]);
  const comments = usePagedResource(loadComments);
  const myRating = profile.rating.mine;
  const canAddComment = !myRating || (comments.value && !comments.value.mineHasComment && !comments.value.mineContentRemoved);
  const canAddPhoto = comments.value?.mineHasPhoto === false && !comments.value.mineContentRemoved;
  const commentDate = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' });

  const [reporting, setReporting] = useState(false);
  const [blocking, setBlocking] = useState(false);

  const [reason, setReason] = useState('');

  const [busy, setBusy] = useState(false);

  const [message, setMessage] = useState('');

  async function pickPhoto() {
    setPreparingPhoto(true);
    setMessage('');
    try {
      const image = await chooseReviewPhoto();
      if (image) setPhoto(image);
    } catch (failure) { setMessage(errorMessage(failure)); }
    finally { setPreparingPhoto(false); }
  }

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
        await api.rate(kind, profile.id, myRating ?? stars, comment.trim(), photo);
        setComment('');
        setPhoto(null);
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
      {comments.items?.map((item, index) => <View key={item.id ?? item.created_at + '/' + index} style={marketProfileStyles.reviewComment}>
        <View style={circuit.row}>
          <Icon name="star" size={16} tint={color.goldInk} />
          <Text style={ui.label}>{item.stars} {t('de 5')}</Text>
          <Text style={ui.small}>{commentDate.format(new Date(item.created_at))}</Text>
        </View>
        {!!item.comment && <Text style={ui.body}>{item.comment}</Text>}
        {!!item.photo && <ReviewPhoto photo={item.photo} />}
        {signedIn && profile.owned && !!item.id && (
          item.reported || reportedReviews.includes(item.id) ? <Text style={ui.small}>{t('Denúncia enviada.')}</Text> :
            <Button variant="secondary" icon="flag-outline" style={{ alignSelf: 'flex-start' }}
              onPress={() => setReportReviewId(item.id)}>{t('Denunciar avaliação')}</Button>
        )}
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
      {canAddComment &&
        <Field label={myRating ? t('Adicionar comentário') : t('Comentário (opcional)')} multiline maxLength={600}
          value={comment} onChangeText={setComment} editable={!busy} />}
      {canAddPhoto && (photo ? <View style={circuit.row}>
        <ReviewPhoto photo={photo} />
        <IconButton name="close" label={t('Remover foto da avaliação')} disabled={busy} onPress={() => setPhoto(null)} />
      </View> : <Button variant="secondary" icon="image-plus" disabled={busy} busy={preparingPhoto}
        onPress={() => void pickPhoto()}>{t('Adicionar foto à avaliação')}</Button>)}
      {(canAddComment || canAddPhoto) && <Button busy={busy}
        disabled={preparingPhoto || (myRating ? !comment.trim() && !photo : !stars)} onPress={() => void submit('rate')}>
        {myRating ? (comment.trim() ? t('Enviar comentário') : t('Enviar foto')) : t('Enviar avaliação')}
      </Button>}
      <Button variant="secondary" icon="flag-outline" disabled={busy} onPress={() => {
        setBlocking(false);
        setReporting(value => !value);
      }}>{t('Denunciar perfil')}</Button>
      {reporting && <>
        <Field icon="flag-outline" label={t('Motivo da denúncia')} value={reason} onChangeText={setReason} maxLength={600} multiline />
        <Button busy={busy} disabled={reason.trim().length < 5} onPress={() => void submit('report')}>{t('Enviar denúncia')}</Button>
      </>}
      {blocking ? <>
        <Text style={ui.body}>{t('O bloqueio oculta todos os perfis desta conta. Você pode desbloquear a conta em Conta.')}</Text>
        <Button variant="danger" busy={busy} onPress={() => void submit('block')}>{t('Confirmar bloqueio')}</Button>
        <Button variant="secondary" disabled={busy} onPress={() => setBlocking(false)}>{t('Cancelar')}</Button>
      </> : <Button variant="secondary" disabled={busy} onPress={() => {
        setReporting(false);
        setBlocking(true);
      }}>{t('Bloquear perfil')}</Button>}
      <Text accessibilityLiveRegion="polite" style={ui.small}>{message}</Text>
    </Panel>}
    {!!reportReviewId && <ReviewReportSheet kind={kind} reviewId={reportReviewId} close={() => setReportReviewId(undefined)}
      sent={() => {
        setReportedReviews(current => [...current, reportReviewId]);
        setReportReviewId(undefined);
      }} />}
  </>;

}

function ReviewReportSheet({ kind, reviewId, close, sent }: { kind: 'vendor' | 'market'; reviewId: string; close: () => void; sent: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    if (busy || reason.trim().length < 5) return;
    setBusy(true);
    setError('');
    try { await api.reportReview(kind, reviewId, reason.trim()); sent(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  return <Sheet title={t('Denunciar avaliação')} onClose={() => { if (!busy) close(); }}>
    <Field label={t('Motivo da denúncia')} multiline maxLength={600} value={reason} onChangeText={setReason} editable={!busy} />
    <ErrorText>{error}</ErrorText>
    <Button busy={busy} disabled={reason.trim().length < 5} onPress={() => void submit()}>{t('Enviar denúncia')}</Button>
  </Sheet>;
}

type ProfileSection = 'identity' | 'details' | 'photos';
const profileSections: readonly ProfileSection[] = ['identity', 'details', 'photos'];
const vendorRegistrationSteps: readonly RegistrationStep[] = ['identity', 'details', 'photos', 'review'];
const marketRegistrationSteps: readonly RegistrationStep[] = ['identity', 'details', 'schedule', 'photos', 'review'];
const registrationTitles = {
  identity: 'Dados do perfil', details: 'Localização e categorias', schedule: 'Datas e horários',
  photos: 'Fotos', review: 'Revisar cadastro',
};
const registrationInstructions = {
  identity: 'Informe o nome e o WhatsApp com DDD. A foto de perfil é opcional.',
  details: 'Escolha a cidade e pelo menos uma categoria.',
  schedule: 'Escolha a frequência e os horários da feira.',
  photos: 'Adicione fotos para apresentar seu perfil. Você pode pular esta etapa.',
  review: 'Confira os dados antes de publicar. Use Editar para corrigir uma seção.',
};
type ProfileEditorProps = {
  kind: Kind; initial?: Profile; done: (id: string, city: City) => void; cancel: () => void; scrollToTop: () => void;
  renderPage: RenderPage;
};

export function ExistingProfileEditor({ id, kind, ...props }: Omit<ProfileEditorProps, 'initial'> & { id: string }) {
  const load = useCallback((signal: AbortSignal) => kind === 'market' ? api.marketManagement(id, signal, true) : api.vendor(id, signal), [id, kind]);
  const result = useResource<Profile | null>(load);
  const owned = !!result.value?.owned;
  const { cancel } = props;

  useEffect(() => {
    if (owned || Platform.OS === 'web') return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { cancel(); return true; });
    return () => listener.remove();
  }, [owned, cancel]);

  if (!result.value?.owned) return props.renderPage(<>
    <NetworkState {...result} retry={result.reload} />
    {!result.loading && !result.error && <Empty title={t('Perfil indisponível')} body={t('Este cadastro não está disponível.')} />}
  </>);

  return <ProfileEditor {...props} kind={kind} initial={result.value} />;
}

export function ProfileEditor(props: ProfileEditorProps & { draftKey?: string; inviteRegistration?: InviteReference }) {
  const { draftKey, renderPage } = props;
  const load = useCallback(() => draftKey ? loadRegistrationDraft(draftKey) : Promise.resolve(undefined), [draftKey]);
  const { value, loading } = useResource(load, 0, !!draftKey);
  if (loading) return renderPage(<NetworkState loading retry={() => {}} />);
  return <ProfileEditorForm {...props} savedDraft={value?.draft} savedPhotos={value?.photos} />;
}

function ProfileEditorForm({ kind, initial, done, cancel, scrollToTop, renderPage, draftKey, savedDraft, savedPhotos, inviteRegistration }:
  ProfileEditorProps & { draftKey?: string; inviteRegistration?: InviteReference; savedDraft?: RegistrationDraft; savedPhotos?: RegistrationPhotos }) {

  const market = kind === 'market';
  const base = initial as Market | undefined;

  const [name, setName] = useState(savedDraft?.name ?? initial?.name ?? '');

  const [ownerName, setOwnerName] = useState(savedDraft?.ownerName ?? initial?.owner_name ?? '');

  const [description, setDescription] = useState(savedDraft?.description ?? initial?.description ?? '');

  const [profileCategories, setProfileCategories] = useState<Category[]>(savedDraft?.categories ?? initial?.categories ?? (initial ? [initial.category] : []));
  const [subcategories, setSubcategories] = useState<VendorSubcategories>(savedDraft?.subcategories ?? initial?.subcategories ?? {});
  const [categoriesOpen, setCategoriesOpen] = useState(false);

  const defaultCity = useDefaultCity();
  const [city, setCity] = useState<City | undefined>(savedDraft ? savedDraft.city : initial?.city ?? defaultCity);

  const [address, setAddress] = useState(savedDraft?.address ?? base?.address ?? '');

  const [point, setPoint] = useState<Point | null>(savedDraft?.point ?? (base && market ? marketPoint(base) : null));
  const [locationBusy, setLocationBusy] = useState(false);
  const [locationError, setLocationError] = useState('');
  const [lookupPoint, setLookupPoint] = useState<Point>();
  const [addressSearch, setAddressSearch] = useState('');
  const [mapVersion, setMapVersion] = useState(0);
  const locationRevision = useRef(0);

  const locateMarket = useCallback(async () => {
    const revision = ++locationRevision.current;
    setLocationBusy(true); setLocationError('');
    setAddressSearch('');
    setLookupPoint(undefined);
    try {
      const found = await readDevicePoint();
      if (revision !== locationRevision.current) return;
      setPoint(found); setLookupPoint(found); setMapVersion(value => value + 1);
    } catch (failure) {
      if (revision === locationRevision.current) {
        setLocationError(failure instanceof Error ? failure.message : t('Informe o endereço ou marque o ponto no mapa.'));
        setLocationBusy(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!lookupPoint) return;
    const revision = locationRevision.current;
    const controller = new AbortController();
    let active = true;
    const isCurrent = () => active && revision === locationRevision.current;
    const delay = setTimeout(() => void (async () => {
      const timeout = setTimeout(() => controller.abort(), 9_000);
      try {
        const found = await reverseAddress(lookupPoint, controller.signal);
        if (!isCurrent()) return;
        setCity(found.city);
        setAddress(found.address);
        if (!found.city) setLocationError(t('Selecione a cidade do endereço da feira.'));
        else if (!found.address) setLocationError(t('Ponto selecionado. Complete o endereço da feira.'));
      } catch {
        if (!isCurrent()) return;
        setCity(undefined);
        setAddress('');
        setLocationError(t('Não foi possível buscar o endereço. Informe o endereço e a cidade da feira.'));
      } finally {
        clearTimeout(timeout);
        if (isCurrent()) setLocationBusy(false);
      }
    })(), 700);
    return () => { active = false; clearTimeout(delay); controller.abort(); };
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

  const [phone, setPhone] = useState(savedDraft?.phone ?? initial?.phone ?? '');

  useEffect(() => {

    if (initial) return;

    const controller = new AbortController();

    api.accountProfile(controller.signal).then(profile => {

      if (!controller.signal.aborted) { setOwnerName(value => value || profile.name || ''); setPhone(value => value || profile.phone || ''); }

    }).catch(() => {});

    return () => controller.abort();

  }, [initial]);

  const [photos, setPhotos] = useState(savedPhotos?.photos ?? initial?.photos ?? []);
  const [heroPhotos, setHeroPhotos] = useState(savedPhotos?.heroPhotos ?? initial?.hero_photos ?? (market ? initial?.photos ?? [] : []));
  const [profileSection, setProfileSection] = useState<ProfileSection>();
  const [registrationStep, setRegistrationStep] = useState<RegistrationStep>(savedDraft?.step ?? 'identity');
  const [returnToReview, setReturnToReview] = useState(savedDraft?.returnToReview ?? false);
  const [showValidation, setShowValidation] = useState(false);
  const [productDescriptions, setProductDescriptions] = useState(savedDraft?.productDescriptions ?? initial?.product_descriptions ?? []);

  const [photoBusy, setPhotoBusy] = useState(false);

  const [avatar, setAvatar] = useState(savedPhotos?.avatar ?? initial?.cover ?? null);

  const [avatarBusy, setAvatarBusy] = useState(false);

  const [instagram, setInstagram] = useState(savedDraft?.instagram ?? initial?.instagram ?? '');

  const [busy, setBusy] = useState(false);

  const [error, setError] = useState('');

  const [schedule, setSchedule] = useState(() => savedDraft?.schedule ?? marketScheduleDraft(today(city)));
  const changeSchedule = (values: Partial<MarketScheduleDraft>) => setSchedule(current => ({ ...current, ...values }));
  const saved = useRef(false);
  const [draftError, setDraftError] = useState('');
  const savedAnyPhotos = useRef(!!savedPhotos);

  useEffect(() => {
    if (!draftKey || saved.current) return;
    let active = true;
    void saveRegistrationDraft(draftKey, {
      name, ownerName, phone, instagram, description, categories: profileCategories, subcategories, city, address, point,
      schedule, step: registrationStep, returnToReview, productDescriptions,
    }).then(ok => {
      if (active && !ok) setDraftError('Não foi possível salvar o rascunho neste navegador.');
    });
    return () => { active = false; };
  }, [address, city, description, draftKey, instagram, name, ownerName, phone, point, productDescriptions,
    profileCategories, registrationStep, returnToReview, schedule, subcategories]);

  useEffect(() => {
    if (!draftKey || saved.current || (!savedAnyPhotos.current && !photos.length && !heroPhotos.length && !avatar)) return;
    savedAnyPhotos.current = true;
    let active = true;
    void saveRegistrationPhotos(draftKey, { photos, heroPhotos, avatar }).then(ok => {
      if (active && !ok) setDraftError('Não foi possível salvar as fotos do rascunho.');
    });
    return () => { active = false; };
  }, [avatar, draftKey, heroPhotos, photos]);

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

  const openProfileSection = useCallback((section?: ProfileSection) => {
    setProfileSection(section);
    setError('');
    Keyboard.dismiss();
    scrollToTop();
  }, [scrollToTop]);

  const goBack = useCallback(() => {
    if (formBusy) return;
    if (initial) {
      if (profileSection) openProfileSection();
      else cancel();
    } else if (returnToReview) goToStep('review');
    else if (stepIndex > 0) goToStep(registrationSteps[stepIndex - 1]);
    else cancel();
  }, [cancel, formBusy, goToStep, initial, openProfileSection, profileSection, registrationSteps, returnToReview, stepIndex]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { goBack(); return true; });
    return () => listener.remove();
  }, [goBack]);

  function validationFor(step: RegistrationStep): string {
    if (step === 'identity') {
      if (name.trim().length < 2) return market ? t('Informe o nome da feira.') : t('Informe o nome de exposição.');
      if (!market && ownerName.trim().length < 2) return errorMessage({ message: 'invalid_owner_name' });
      if (!normalizedPhone) return errorMessage({ message: 'invalid_phone' });
      if (!market && instagram.trim() && !handle) return errorMessage({ message: 'invalid_instagram' });
    }
    if (step === 'details') {
      if (market && locationBusy) return t('Aguarde a busca do endereço.');
      if (!city) return t('Selecione o estado e a cidade em Escolher cidade.');
      if (market && address.trim().length < 2) return t('Informe o endereço da feira.');
      if (!profileCategories.length) return t('Selecione pelo menos uma categoria.');
    }
    if (step === 'schedule' && market && !initial) return marketScheduleError(schedule, today(city));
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

  async function save() {
    if (formBusy) return;
    for (const step of registrationSteps) {
      const issue = validationFor(step);
      if (!issue) continue;
      if (initial && (step === 'identity' || step === 'details')) {
        openProfileSection(step);
        setError(issue);
      }
      else { goToStep(step, true); setShowValidation(true); }
      return;
    }
    if (!city || !normalizedPhone) return;

    setBusy(true);
    setError('');
    const primary = initial && profileCategories.includes(initial.category) ? initial.category : profileCategories[0];
    const values: ProfileDraft = {
      name, description, category: primary, city_id: city.id, df_region_id: city.dfRegionId ?? null, phone: normalizedPhone, photos,
      product_descriptions: market ? undefined : photos.map((_, index) => productDescriptions[index] ?? ''),
      hero_photos: heroPhotos, published: true, address, lat: point?.lat, lng: point?.lng,
      avatar, categories: profileCategories,
      ...(market ? {} : { instagram: handle, owner_name: ownerName.trim(), subcategories: selectedSubcategories }),
    };

    try {
      const id = market && !initial ? await api.registerMarket(values, marketScheduleInput(schedule))
        : inviteRegistration?.request && !initial && !market
          ? await api.registerInvitedVendor(values, inviteRegistration.id, inviteRegistration.token, inviteRegistration.request)
          : await api.saveProfile(kind, initial?.id ?? null, values, initial);
      if (draftKey) {
        saved.current = true;
        clearRegistrationDraft(draftKey);
      }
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
      <PhoneField business city={city} value={phone} onChange={setPhone} />
      {!market && <Field label={t('Instagram (opcional)')} social="instagram" value={instagram}
        onChangeText={setInstagram} autoCapitalize="none" autoCorrect={false} />}
      <Button variant="secondary" icon="camera-plus-outline" disabled={busy || photoBusy} busy={avatarBusy} onPress={() => void pickAvatar()}>
        {avatar ? t('Trocar foto de perfil') : t('Adicionar foto de perfil')}
      </Button>
      {avatar && <Button variant="danger" disabled={formBusy} onPress={() => setAvatar(null)}>{t('Remover foto de perfil')}</Button>}
    </>;
  }

  function selectCategory(category: Category, included: boolean, labels?: string[]) {
    setProfileCategories(current => {
      if (!included) return current.filter(value => value !== category);
      return current.includes(category) ? current : [...current, category];
    });
    if (labels) setSubcategories(current => ({ ...current, [category]: labels }));
  }

  function renderCategoryPicker() {
    return <>
      <SectionHeading>{t('Categorias')}</SectionHeading>
      <PickerField icon="shape-outline" value={t(profileCategories.length ? 'Editar categorias' : 'Selecionar categorias')}
        expanded={categoriesOpen} disabled={formBusy} onPress={() => {
          Keyboard.dismiss();
          setCategoriesOpen(true);
        }} />
      {!!profileCategories.length && <CategoryTags values={profileCategories} />}
    </>;
  }

  const categoryMenu = categoriesOpen && <ProfileCategoryMenuSheet selected={profileCategories} onSelect={selectCategory}
    subcategories={market ? undefined : subcategories} onClose={() => setCategoriesOpen(false)} />;

  function renderDetails() {
    return <>
      <CityField city={city} onChange={value => {
        if (value?.id === city?.id && (value?.dfRegionId ?? null) === (city?.dfRegionId ?? null)) return;
        ++locationRevision.current;
        setLocationBusy(false);
        setLocationError('');
        setCity(value);
        if (value?.id !== city?.id) setPoint(null);
        setMapVersion(version => version + 1);
        setLookupPoint(undefined);
        setAddressSearch('');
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
          setLocationBusy(true);
          setLocationError('');
          setAddressSearch('');
          setPoint(value);
          setLookupPoint(value);
        }} />}
      </>}
      {renderCategoryPicker()}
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
    return <MarketScheduleFields draft={schedule} change={changeSchedule} minimumDay={today(city)} />;
  }

  function renderReview<Step extends RegistrationStep>(sections: readonly Step[], editSection: (step: Step) => void) {
    const review: Partial<Record<RegistrationStep, ReactNode>> = {
      identity: <View style={registrationStyles.identity}>
        <Avatar name={name} photo={avatar} size={62} />
        <View style={[registrationStyles.fill, ui.field]}>
          <Text style={ui.label}>{name.trim() || profileNameLabel}</Text>
          {!market && !!ownerName.trim() && <Text style={ui.body}>{ownerName.trim()}</Text>}
          <Text style={ui.body}>{displayCircuitoPhone(phone, cityCountry(city)) || t('WhatsApp não informado')}</Text>
          {!!handle && <Text style={ui.body}>@{handle}</Text>}
        </View>
      </View>,
      details: <>
        <Text style={ui.body}>{city ? cityLabel(city) : t('Cidade não informada')}</Text>
        {market && <Text style={ui.body}>{address.trim() || t('Endereço não informado')}</Text>}
        <CategoryTags values={profileCategories} />
        {!market && <VendorSubcategoryTags value={selectedSubcategories} />}
        {!!description.trim() && <Text style={ui.body}>{description.trim()}</Text>}
      </>,
      schedule: market ? <MarketScheduleSummary draft={schedule} /> : null,
      photos: <>
        {heroPhotos.length || photos.length ? <>
          <Text style={ui.body}>{heroPhotos.length}{' ' + t('na capa ·') + ' '}{photos.length} {market ? t('na galeria') : t('de produtos')}</Text>
          <PhotoStrip photos={heroPhotos.slice(0, 2).concat(photos.slice(0, 4))} />
        </> : <Text style={ui.body}>{t('Sem fotos de capa ou galeria.')}</Text>}
      </>,
    };
    return sections.map(step => (
      <View key={step} style={registrationStyles.reviewSection}>
        <View style={registrationStyles.reviewHeader}>
          <Text accessibilityRole="header" style={[ui.label, registrationStyles.fill]}>{t(registrationTitles[step])}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t('Editar {0}', t(registrationTitles[step]).toLocaleLowerCase(locale()))}
            disabled={formBusy} onPress={() => editSection(step)}
            style={({ pressed }) => [registrationStyles.edit, (pressed || formBusy) && ui.pressed]}>
            <Icon name="pencil-outline" size={16} /><Text style={registrationStyles.editLabel}>{t('Editar')}</Text>
          </Pressable>
        </View>
        {review[step]}
      </View>
    ));
  }

  const renderPhotos = () => <>{renderHeroPhotos()}{renderGallery()}</>;

  if (!initial) {
    const review = registrationStep === 'review';
    const hasPhotos = heroPhotos.length > 0 || photos.length > 0;
    const nextLabel = review ? (market ? t('Publicar feira') : t('Publicar expositor'))
      : returnToReview ? t('Concluir edição')
      : registrationStep === 'photos' ? (hasPhotos ? t('Revisar cadastro') : t('Pular fotos'))
      : t('Continuar');
    const fields = {
      identity: renderIdentity, details: renderDetails, schedule: renderSchedule,
      photos: renderPhotos, review: () => renderReview(registrationSteps.slice(0, -1), step => goToStep(step, true)),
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
        {!!draftError && <Text style={ui.small}>{t(draftError)}</Text>}
        <ErrorText>{(showValidation && validationFor(registrationStep)) || error}</ErrorText>
        <Button icon={review ? 'check' : 'arrow-right'} busy={busy} disabled={photoBusy || avatarBusy}
          onPress={review ? () => void save() : nextStep}>{busy ? t('Publicando…') : nextLabel}</Button>
      </Panel>
      {categoryMenu}
    </>, { back: { onPress: goBack, disabled: formBusy } });
  }

  const profileFields = { identity: renderIdentity, details: renderDetails, photos: renderPhotos };

  return renderPage(<>
    <Panel>
      {profileSection ? <>
        <Text accessibilityRole="header" style={ui.sectionTitle}>{t(registrationTitles[profileSection])}</Text>
        {profileFields[profileSection]()}
        <ErrorText>{error}</ErrorText>
        <Button icon="check" disabled={formBusy} onPress={goBack}>{t('Concluir edição')}</Button>
      </> : <>
        <Text accessibilityRole="header" style={ui.sectionTitle}>{t('Revisar cadastro')}</Text>
        <Text style={ui.body}>{t('Confira os dados e use Editar para alterar uma seção.')}</Text>
        {renderReview(profileSections, openProfileSection)}
        <ErrorText>{error}</ErrorText>
        <Button icon="check" busy={busy} disabled={photoBusy || avatarBusy}
          onPress={() => void save()}>{t('Salvar alterações')}</Button>
      </>}
    </Panel>
    {categoryMenu}
  </>, { back: { onPress: goBack, disabled: formBusy } });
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
});

export function ScheduleEditor({ market, date, configureSchedule, done, cancel }: {

  market: Market; date?: MarketDate; configureSchedule: boolean; done: () => void; cancel: () => void;

}) {

  const schedule = configureSchedule ? market.schedule : null;
  const minimumDay = today(market.city);
  const [draft, setDraft] = useState(() => marketScheduleDraft(minimumDay, schedule, date, market.dates));
  const unavailableDays = market.dates?.filter(item => item.canceled || item.ended).map(item => item.day);
  const change = (values: Partial<MarketScheduleDraft>) => setDraft(current => ({ ...current, ...values }));

  const [confirmCancel, setConfirmCancel] = useState(false);

  const [busy, setBusy] = useState(false);

  const [error, setError] = useState('');

  async function save(cancelDate = false) {

    if (busy) return;
    const validation = cancelDate ? '' : marketScheduleError(draft, minimumDay, schedule?.first_day, !configureSchedule);
    if (validation) return setError(validation);

    setBusy(true); setError('');

    try {

      if (configureSchedule) await api.saveMarketSchedule(market.id, marketScheduleInput(draft));
      else await api.saveDate(market.id, date?.id ?? null, { day: draft.day, starts: draft.starts, ends: draft.ends }, cancelDate);

      done();

    } catch (failure) { setError(errorMessage(failure)); }

    finally { setBusy(false); }

  }

  return <>

    <MarketScheduleFields draft={draft} change={change} minimumDay={minimumDay}
      chooseMode={configureSchedule} schedule={schedule} unavailableDays={unavailableDays} />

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

