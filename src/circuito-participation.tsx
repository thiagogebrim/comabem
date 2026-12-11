import { displayDate, displayDistance, locale, t } from './circuito-language';
import type { DiscoveryLocation } from './circuito-discovery-location';
import { useDefaultCity } from './circuito-preferences';
import { useCoverWindow, useMarketCovers } from './discovery-covers';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { BackHandler, Image, Pressable, StyleSheet, Text, View, type ViewProps } from 'react-native';
import Animated, { cubicBezier, useReducedMotion } from 'react-native-reanimated';

import { api, categories, errorMessage, openingCategoryMismatchMessage, type ApplicationAlertDate, type Category, type MarketDate, type Opening, type OpeningCategory, type Participation,

  type ParticipationFilter } from './circuito-api';

import { CardList, categoryIcons, CategoryField, CategoryTags, dateAndTime, DiscoveryLocationField, feeLabel, FormActions, NetworkState, openUrl, Panel, ParticipationFeeField, ProfileSummary, RatingSummary, styles as circuit,

  SubcategoryTags, today, usePagedResource, useResource, type RenderPage } from './circuito-ui';

import { addDays, DateField } from './calendar';
import { CategoryTiles } from './circuito-categories';

import { cityCountry, cityDisplayName, cityLabel, formatPriceInput, parsePrice, photoUri, type City } from './model';

import { Button, Chip, Empty, ErrorText, Field, Icon, PickerField, SectionHeading, Sheet, color, styles as ui } from './ui';

const statuses: Record<Participation['status'], string> = {

  applied: 'Inscrição pendente', invited: 'Convite pendente', confirmed: 'Confirmada',

  declined: 'Recusada', canceled: 'Cancelada', withdrawn: 'Retirada',

};

function weekday(day: string) {
  return new Intl.DateTimeFormat(locale(), { weekday: 'long', timeZone: 'UTC' }).format(new Date(day + 'T00:00:00Z'));
}

function defaultEndDate(start: string) {
  return start ? addDays(start, 30) : '';
}

async function loadOrganizerApplications(marketId?: string, signal?: AbortSignal) {
  const applications = new Map<string, Participation>();
  for (let offset = 0; ; offset += 60) {
    const { entries } = await api.dashboard({ section: 'entries', offset, marketId, status: 'pending', signal });
    const groups = new Set<string>();
    for (const entry of entries) {
      groups.add(entry.series_id + '/' + entry.vendor_id);
      if (entry.organizer && entry.status === 'applied' && !entry.ended && !entry.canceled) applications.set(entry.id, entry);
    }
    if (groups.size < 60) return [...applications.values()];
  }
}

export async function loadOrganizerPending(signal: AbortSignal) {
  const summary = await api.organizerPending(signal);
  if (summary) return summary;
  const pending = new Map<string, { market_id: string; day: string; count: number }>();
  for (const item of await loadOrganizerApplications(undefined, signal)) {
    const earliest = pending.get(item.market_id);
    if (!earliest || item.day < earliest.day) pending.set(item.market_id, { market_id: item.market_id, day: item.day, count: 1 });
    else if (item.day === earliest.day) earliest.count += 1;
  }
  return [...pending.values()];
}

export function OrganizerApprovals({ marketId, day, category, revision, onChange, openVendor, openListing }: {
  marketId: string; day: string; category?: OpeningCategory; revision: number; onChange: () => void;
  openVendor: (id: string) => void; openListing: (id: string) => void;
}) {
  const load = useCallback(async (offset: number, signal: AbortSignal) => {
    const page = await api.organizerApprovals(marketId, day, category, offset, signal);
    if (page) return page;
    const all = (await loadOrganizerApplications(marketId, signal)).filter(item =>
      (item.day === day || item.scope_days.includes(day)) && (!category || item.category === category));
    return { items: all.slice(offset, offset + 20), more: all.length > offset + 20 };
  }, [marketId, day, category]);
  const result = usePagedResource(load, revision);
  const entries = result.items;
  return <>
    <NetworkState {...result} retry={result.reload} />
    {entries?.length === 0 && <Text style={ui.body}>{t('Nenhuma inscrição aguardando aprovação para esta data.')}</Text>}
    <CardList>
      {entries?.map(item => <ParticipationCard key={item.id} items={[item]} saved={onChange} openVendor={openVendor}
        allowApproval marketContext openListing={() => openListing(item.series_id)} />)}
    </CardList>
    {result.more && <Button variant="secondary" busy={result.moreBusy} onPress={result.loadMore}>{t('Ver mais')}</Button>}
    <ErrorText>{result.moreError}</ErrorText>
  </>;
}

export type ApplicationDecisionAlert = {
  status: 'pending' | 'confirmed' | 'declined';
  vendorId?: string;
  dates?: ApplicationAlertDate[];
};

export function ParticipationHub({ marketId, initialSection = 'entries', listingId, listingDay, decisionAlert, initialPending, vendorMode, revision, discoveryLocation, discoveryRadius,
  editOpening, openVendor, openMarket, applyOpening, onChange, addVendor, renderPage }: {

  marketId?: string; initialSection?: 'openings' | 'entries'; revision: number;

  listingId?: string; listingDay?: string; decisionAlert?: ApplicationDecisionAlert; initialPending?: boolean;
  discoveryLocation?: DiscoveryLocation; discoveryRadius: number;

  openMarket: (id: string) => void; vendorMode: boolean; openVendor: (id: string) => void;

  editOpening: (opening: Opening) => void; applyOpening: (opening: Opening) => void; onChange: () => void;
  addVendor: () => void; renderPage: RenderPage;

}) {

  const fromAgenda = vendorMode && !!listingId && initialSection === 'entries';
  const alertDecision = listingId ? decisionAlert : undefined;
  const fromApprovalAlert = vendorMode && alertDecision?.status === 'confirmed';
  const [showAllAlertDates, setShowAllAlertDates] = useState(false);
  const alertDates = alertDecision?.dates?.length ? alertDecision.dates : undefined;
  const focusAlertDates = !!alertDates && !showAllAlertDates;
  const [detailTab, setDetailTab] = useState<'details' | 'applications' | undefined>(listingId && initialSection === 'entries' ? 'applications' : undefined);
  const [applicationFilter, setApplicationFilter] = useState<'pending' | 'confirmed' | 'declined' | 'all' | undefined>(initialPending ? 'pending' : undefined);
  const [categoryFilter, setCategoryFilter] = useState<Category>();
  const [choosingCategory, setChoosingCategory] = useState(false);

  const [requestedSection, setSection] = useState(initialSection);

  const defaultCity = useDefaultCity();
  const browseLocation = requestedSection === 'openings' ? discoveryLocation : undefined;
  const filterCity = browseLocation ? browseLocation.city : defaultCity;
  const point = browseLocation?.point;
  const nearby = useMemo(() => point ? { point, radius: discoveryRadius } : undefined, [discoveryRadius, point]);
  const waitingForLocation = !!browseLocation?.waitingForLocation;
  const locationKey = nearby ? `${nearby.point.lat}/${nearby.point.lng}/${nearby.radius}`
    : `${browseLocation?.city?.id ?? ''}/${browseLocation?.city?.dfRegionId ?? ''}`;
  const [pagination, setPagination] = useState<{ locationKey: string; page: number }>();
  const page = pagination?.locationKey === locationKey ? pagination.page : 0;
  function setPage(next: number) { setPagination({ locationKey, page: next }); }

  const [customRange, setRange] = useState<{ start: string; end: string }>();
  const defaultStart = marketId ? '' : today(filterCity, !!point);
  const range = customRange ?? { start: defaultStart, end: defaultEndDate(defaultStart) };

  const [statusFilter, setStatusFilter] = useState<ParticipationFilter | undefined>(initialPending ? 'pending' : 'open');


  const [filterMarket, setFilterMarket] = useState<{ id: string; name: string } | null>();
  const [choosingMarket, setChoosingMarket] = useState(false);
  const [marketPickerUsed, setMarketPickerUsed] = useState(false);
  const needsMarketOptions = !listingId && !marketId && (!vendorMode || marketPickerUsed);
  const marketOptionsCity = vendorMode && !nearby ? filterCity?.id : undefined;
  const marketOptionsRegion = vendorMode && !nearby ? filterCity?.dfRegionId : undefined;
  const loadMarkets = useCallback((signal: AbortSignal) => needsMarketOptions
    ? api.listingMarkets(signal, marketOptionsCity, marketOptionsRegion, nearby) : Promise.resolve([]),
    [needsMarketOptions, marketOptionsCity, marketOptionsRegion, nearby]);
  const refreshRevision = revision + (browseLocation?.refreshRevision ?? 0);
  const marketOptions = useResource(loadMarkets, refreshRevision, !waitingForLocation);
  const defaultAdminMarket = !vendorMode && requestedSection === 'openings' ? marketOptions.value?.[0]?.id : undefined;
  const effectiveMarket = marketId ?? (filterMarket === undefined ? defaultAdminMarket : filterMarket?.id);
  const [openingStatus, setOpeningStatus] = useState<'open' | 'closed'>('open');
  const allMarketsLabel = nearby ? t('Feiras em até {0}', displayDistance(nearby.radius, 0))
    : vendorMode && requestedSection === 'openings' && filterCity ? t('Todas as feiras em {0}', cityDisplayName(filterCity)) : t('Todas as feiras');
  const visibleMarkets = marketOptions.value ?? [];
  const marketLabel = visibleMarkets.find(item => item.id === effectiveMarket)?.name ?? filterMarket?.name ?? allMarketsLabel;

  const entryStatus = !listingId && requestedSection === 'entries' ? statusFilter : undefined;

  const rangeReady = !!range.start && !!range.end;

  const searchByRange = requestedSection === 'openings' && vendorMode && rangeReady;

  const openingDay = listingDay ?? (searchByRange ? range.start : undefined);

  const openingEnd = searchByRange ? range.end : undefined;

  const activeCategory = !listingId && requestedSection === 'openings' ? categoryFilter : undefined;
  const marketAdsId = !listingId ? marketId : undefined;
  const loadMarketHeader = useCallback((signal: AbortSignal) => marketAdsId ? api.marketPage(marketAdsId, signal, true) : Promise.resolve(null), [marketAdsId]);
  const marketHeader = useResource(loadMarketHeader, revision);
  const cityId = browseLocation && !nearby ? filterCity?.id : undefined;
  const dfRegionId = cityId != null ? filterCity?.dfRegionId : undefined;
  const nearbySearch = effectiveMarket ? undefined : nearby;
  const load = useCallback((signal: AbortSignal) => api.dashboard({
    section: listingId ? 'both' : requestedSection, offset: page * 60, marketId: effectiveMarket,
    status: entryStatus, openingId: listingId, openingStatus, openingDay, openingEnd, cityId,
    category: activeCategory, dfRegionId, nearby: nearbySearch, signal,
  }), [activeCategory, cityId, dfRegionId, effectiveMarket, entryStatus, listingId, nearbySearch, openingDay, openingEnd, openingStatus, page, requestedSection]);

  const result = useResource(load, refreshRevision, !waitingForLocation);

  const openings = result.value?.openings ?? [];

  const allEntries = result.value?.entries ?? [];
  const privateListing = !!listingId && allEntries.some(item => item.invite_only);
  const vendorEntries = alertDecision?.vendorId && !showAllAlertDates
    ? allEntries.filter(item => item.vendor_id === alertDecision.vendorId) : allEntries;
  const entries = focusAlertDates
    ? vendorEntries.filter(item => alertDates.some(date => date.participation_id === item.id))
      .map(item => item.canceled ? { ...item, status: 'canceled' as const } : item)
    : vendorEntries;
  const pendingEntries = entries.filter(item => item.status === 'applied' || item.status === 'invited');
  const activeDetailTab = privateListing ? 'applications' : detailTab ?? (pendingEntries.length > 0 ? 'applications' : 'details');
  const confirmedEntries = entries.filter(item => item.status === 'confirmed');
  const declinedEntries = entries.filter(item => item.status === 'declined');
  const applicationEntries = { pending: pendingEntries, confirmed: confirmedEntries, declined: declinedEntries, all: entries };
  const alertFilter = alertDecision && !showAllAlertDates
    ? (fromApprovalAlert && !focusAlertDates) ||
      (focusAlertDates && applicationEntries[alertDecision.status].length !== entries.length)
      ? 'all' : alertDecision.status
    : undefined;
  const activeApplicationFilter = applicationFilter ?? alertFilter ?? (!fromAgenda && pendingEntries.length ? 'pending' : 'all');
  const filteredEntries = listingId ? applicationEntries[activeApplicationFilter] : entries;
  const activeConfirmedDates = confirmedEntries.filter(item => !item.canceled && !item.ended);
  const celebrateApproval = fromApprovalAlert && focusAlertDates && activeConfirmedDates.length === alertDates.length;
  const countApplications = (items: Participation[]) => new Set(items.map(item => item.date_selected ? item.id : item.vendor_id)).size;

  const groups = new Map<string, Participation[]>();

  for (const item of filteredEntries) {

    const key = item.series_id + '/' + item.vendor_id;

    const group = groups.get(key);

    if (group) group.push(item);

    else groups.set(key, [item]);

  }


  const vendorMarketView = !!marketId && vendorMode;

  const section = requestedSection;
  const marketAdsPage = !!marketAdsId && (section === 'openings' || !result.value);
  const marketProfile = marketHeader.value ?? openings[0]?.market_profile;
  const headerPhoto = marketProfile?.hero_photos?.[0] || marketProfile?.photos?.[0];
  const headerPhotoId = marketAdsPage && !marketHeader.loading && marketProfile && !headerPhoto ? marketAdsId ?? '' : '';
  const headerPhotos = useMarketCovers(headerPhotoId, revision, api.marketBannerPhotos);
  const marketPhoto = headerPhoto || headerPhotos.covers.get(headerPhotoId);
  const minimumDay = today(marketHeader.value?.city ?? filterCity, !!point);

  const showOpeningResults = !vendorMode || !!marketId || rangeReady;

  const refresh = onChange;

  function switchSection(next: typeof section) {

    setSection(next);

    setStatusFilter(vendorMode && next === 'entries' ? 'pending' : 'open');

    setPage(0);

  }

  function filterEntries(status?: ParticipationFilter) {

    setStatusFilter(status);

    setPage(0);

  }

  function filterCategory(category?: Category) {
    setCategoryFilter(category);
    setPage(0);
    setChoosingCategory(false);
  }

  function resetMarketFilter() {
    setFilterMarket(undefined);
    setPage(0);
  }

  if (vendorMode && !listingId && result.value?.can_view_openings === false) return renderPage(<>
    <Empty title={t('Nenhum negócio cadastrado')} body={t('Cadastre seu primeiro negócio para se inscrever nas feiras.')} />
    <Button icon="plus" onPress={addVendor}>{t('Cadastrar expositor')}</Button>
  </>);

  return renderPage(<>

    {marketAdsPage && marketAdsId ? <Panel>
      {!!marketPhoto && <Image source={{ uri: photoUri(marketPhoto) }} resizeMode="cover" style={participationStyles.openingImage} />}
      {marketProfile ? <>
        <Text accessibilityRole="header" style={ui.sectionTitle}>{marketProfile.name}</Text>
        <RatingSummary value={marketProfile.rating} />
        <Text style={ui.small}>{cityLabel(marketProfile.city)}</Text>
        <NetworkState loading={false} error={headerPhotos.error} retry={headerPhotos.retry} />
      </> : <>
        <Text style={ui.label}>{t('Feira')}</Text>
        <NetworkState {...marketHeader} retry={marketHeader.reload} />
      </>}
    </Panel> : !listingId && marketId && <Text style={ui.body}>{marketHeader.value?.name}</Text>}

    {!listingId && vendorMode && !vendorMarketView && <View style={circuit.row}>

      <Chip label={t('Buscar vagas')} selected={requestedSection === 'openings'} onPress={() => switchSection('openings')} />

      <Chip label={t('Minhas inscrições')} selected={requestedSection === 'entries'} onPress={() => switchSection('entries')} />

    </View>}

    {!listingId && !marketId && <>
      <SectionHeading>{t('Filtros')}</SectionHeading>
      {browseLocation && <DiscoveryLocationField location={browseLocation} onChoose={city => {
        browseLocation.chooseCity(city);
        resetMarketFilter();
      }} onLocate={() => {
        resetMarketFilter();
        return browseLocation.locate();
      }} />}
      <PickerField icon="storefront-outline" value={marketLabel}
        expanded={choosingMarket} onPress={() => { setMarketPickerUsed(true); setChoosingMarket(true); }} />
      {needsMarketOptions && !choosingMarket && !vendorMode && <NetworkState {...marketOptions} retry={marketOptions.reload} />}
      {choosingMarket && <Sheet title={t('Filtrar por feira')} onClose={() => setChoosingMarket(false)}>
        <NetworkState {...marketOptions} retry={marketOptions.reload} />
        <Button variant="secondary" onPress={() => { setFilterMarket(null); setChoosingMarket(false); setPage(0); }}>{allMarketsLabel}</Button>
        {visibleMarkets.map(item => <Button key={item.id} variant="secondary" onPress={() => { setFilterMarket(item); setChoosingMarket(false); setPage(0); }}>{item.name}</Button>)}
      </Sheet>}
    </>}

    {!listingId && section === 'openings' && <>
      <PickerField icon={categoryFilter ? categoryIcons[categoryFilter] : 'shape-outline'}
        value={t(categoryFilter ? categories[categoryFilter] : 'Todas as categorias')}
        expanded={choosingCategory} onPress={() => setChoosingCategory(true)} />
      {choosingCategory && <Sheet title={t('Categorias')} onClose={() => setChoosingCategory(false)}>
        <CategoryTiles selected={categoryFilter} choose={filterCategory} clear={filterCategory} />
      </Sheet>}
    </>}
    {!listingId && vendorMode && section === 'openings' && <>
      <Text style={ui.body}>{marketId ? t('Selecione as duas datas para filtrar os anúncios desta feira.') :
        t('Selecione a data inicial e a data final para ver os anúncios.')}</Text>
      <DateField label={t('Data inicial')} value={range.start} min={minimumDay} onChange={start => {
        setRange({ start, end: !range.end || !range.start || range.end === defaultEndDate(range.start) || range.end < start ? defaultEndDate(start) : range.end });
        setPage(0);
      }} />
      <DateField label={t('Data final')} value={range.end} min={range.start || minimumDay}
        onChange={end => { setRange({ ...range, end }); setPage(0); }} />
      {marketId && (range.start || range.end) && <Button variant="secondary" onPress={() => {
        setRange({ start: '', end: '' });
        setPage(0);
      }}>{t('Limpar filtro de datas')}</Button>}
    </>}
    <NetworkState {...result} retry={result.reload} />
    {celebrateApproval && <ApplicationConfirmation />}
    {result.value && fromApprovalAlert && !alertDates && <Text style={ui.body}>
      {t('Alerta anterior. Confira a situação de cada data na inscrição.')}
    </Text>}
    {result.value && focusAlertDates && <View style={circuit.row}>
      <Text style={ui.small}>{alertDates.map(date => displayDate(date.day)).join(' · ')}</Text>
      <Button variant="secondary" onPress={() => { setShowAllAlertDates(true); setApplicationFilter('all'); }}>
        {t('Ver todas as inscrições da vaga')}
      </Button>
    </View>}
    {listingId && !privateListing && (openings[0] || alertDecision) && <View style={circuit.row}>
      <Chip label={t('Detalhes da vaga')} selected={activeDetailTab === 'details'} onPress={() => setDetailTab('details')} />
      <Chip label={t('Inscrições')} selected={activeDetailTab === 'applications'} onPress={() => setDetailTab('applications')} />
    </View>}

    {!listingId && !vendorMode && section === 'openings' && <View style={circuit.row}>
      <Chip label={t('Abertos')} selected={openingStatus === 'open'} onPress={() => { setOpeningStatus('open'); setPage(0); }} />
      <Chip label={t('Fechados')} selected={openingStatus === 'closed'} onPress={() => { setOpeningStatus('closed'); setPage(0); }} />
    </View>}

    {result.value && (listingId ? activeDetailTab === 'details' : section === 'openings') && <>

      {showOpeningResults && openings.length === 0 && <Text style={ui.body}>{listingId ? t('Vaga indisponível.') :

        rangeReady ? t('Nenhum anúncio aberto no período selecionado.') :

        t('Esta feira não está recebendo inscrições para novas vagas.')}</Text>}

      {showOpeningResults && openings.length > 0 && <OpeningCards openings={openings} revision={revision}
        marketContext={marketAdsPage} showTitle={!listingId} apply={applyOpening}
        visit={openMarket} edit={editOpening} saved={refresh} />}

    </>}

    {result.value && (listingId ? (privateListing || openings.length > 0 || !!alertDecision) && activeDetailTab === 'applications' : section === 'entries') && <>

      <Text accessibilityRole="header" style={ui.sectionTitle}>{t('Inscrições')}</Text>
      {listingId && <View style={circuit.row}>
        <Chip label={t('Pendentes ({0})', countApplications(pendingEntries))}
          selected={activeApplicationFilter === 'pending'} onPress={() => setApplicationFilter('pending')} />
        <Chip label={t('Confirmadas ({0})', countApplications(confirmedEntries))}
          selected={activeApplicationFilter === 'confirmed'} onPress={() => setApplicationFilter('confirmed')} />
        <Chip label={t('Recusadas ({0})', countApplications(declinedEntries))}
          selected={activeApplicationFilter === 'declined'} onPress={() => setApplicationFilter('declined')} />
        <Chip label={t('Todas ({0})', countApplications(entries))}
          selected={activeApplicationFilter === 'all'} onPress={() => setApplicationFilter('all')} />
      </View>}

      {!listingId && <View style={circuit.row}>

        {vendorMode && <>
          <Chip label={t('Pendentes')} selected={statusFilter === 'pending'} onPress={() => filterEntries('pending')} />
          <Chip label={t('Recusadas')} selected={statusFilter === 'rejected'} onPress={() => filterEntries('rejected')} />
        </>}
        <Chip label={t('Ativas')} selected={statusFilter === 'open'} onPress={() => filterEntries('open')} />

        <Chip label={t('Canceladas')} selected={statusFilter === 'canceled'} onPress={() => filterEntries('canceled')} />

        <Chip label={t('Todas')} selected={!statusFilter} onPress={() => filterEntries()} />

      </View>}

      {focusAlertDates && fromApprovalAlert && confirmedEntries.length === 0 && <Text style={ui.body}>
        {t('Esta inscrição não está mais confirmada.')}
      </Text>}
      {filteredEntries.length === 0 && <Text style={ui.body}>{t(focusAlertDates && entries.length === 0
        ? 'A inscrição deste alerta não está mais disponível.' : 'Nenhuma inscrição para este filtro.')}</Text>}

      <CardList>
        {[...groups].map(([key, items]) => <ParticipationCard key={key} items={items} saved={() => {
          if (listingId) setDetailTab('applications');
          refresh();
        }} openVendor={openVendor}
          focusDay={fromAgenda ? listingDay : undefined}
          expandHistory={focusAlertDates || (!!listingId && activeApplicationFilter === 'declined')}
          allowApproval={privateListing || !listingId || (!!openings[0] && !openings[0].closed && !openings[0].ended && !openings[0].removed)} />)}
      </CardList>

    </>}

    {result.value && (section !== 'openings' || showOpeningResults) && <>

      <View style={circuit.row}>

        {page > 0 && <Button variant="secondary" onPress={() => setPage(page - 1)}>{t('Página anterior')}</Button>}

        {(!listingId && section === 'openings' ? openings.length : groups.size) === 60 &&

          <Button variant="secondary" onPress={() => setPage(page + 1)}>{t('Próxima página')}</Button>}

      </View>

    </>}

  </>, { summary: listingId && openings[0] ? <View style={participationStyles.detailSummary}>
    <Text accessibilityRole="header" style={ui.sectionTitle}>{openings[0].title || openings[0].market}</Text>
    <Text style={ui.small}>{openings[0].market} · {displayDate(listingDay ?? openings[0].day)}</Text>
    <PendingApprovalTag count={openings[0].pending_approvals} />
  </View> : undefined });

}

function ApplicationConfirmation() {
  const reduceMotion = useReducedMotion();
  return <Panel>
    <View style={participationStyles.confirmationRow} accessibilityLiveRegion="polite">
      <Icon name="check-circle" size={28} tint="#137A42" />
      <Text accessibilityRole="header" style={[ui.sectionTitle, participationStyles.confirmationTitle]}>{t('Inscrição confirmada')}</Text>
      <Animated.View style={reduceMotion ? undefined : {
        animationName: {
          from: { transform: [{ rotate: '0deg' }] },
          '25%': { transform: [{ rotate: '-8deg' }] },
          '65%': { transform: [{ rotate: '8deg' }] },
          to: { transform: [{ rotate: '0deg' }] },
        },
        animationDuration: 280,
        animationTimingFunction: cubicBezier(0.77, 0, 0.175, 1),
      }}>
        <Icon name="handshake-outline" size={30} tint="#137A42" />
      </Animated.View>
    </View>
  </Panel>;
}

function OpeningCards({ openings, revision, marketContext, showTitle, apply, visit, edit, saved }: {
  openings: Opening[]; revision: number; marketContext: boolean; showTitle: boolean;
  apply: (opening: Opening) => void; visit: (marketId: string) => void; edit: (opening: Opening) => void; saved: () => void;
}) {
  const [coverIds, setCoverIds] = useState('');
  const { setListTop, setFrame } = useCoverWindow(setCoverIds);
  const { covers, error, retry } = useMarketCovers(marketContext ? '' : coverIds, revision, api.marketBannerPhotos);
  return <>
    <NetworkState loading={false} error={error} retry={retry} />
    <CardList onLayout={marketContext ? undefined : event => setListTop(event.nativeEvent.layout.y)}>
      {openings.map(opening => <OpeningCard key={opening.id} opening={opening} marketContext={marketContext}
        banner={covers.get(opening.market_id)} showTitle={showTitle}
        onLayout={marketContext ? undefined : event => setFrame(opening.id, event.nativeEvent.layout, opening.market_id)}
        apply={() => apply(opening)} visit={() => visit(opening.market_id)} edit={() => edit(opening)} saved={saved} />)}
    </CardList>
  </>;
}

function acceptsApplications(opening: Opening) {
  return opening.state === 'open' && (!opening.canceled || opening.recurring) && !opening.removed && !opening.ended;
}

function OpeningSubcategoryTags({ opening }: { opening: Opening }) {
  if (opening.subcategories?.length) return <SubcategoryTags values={opening.subcategories} />;
  return opening.subcategory ? <Text style={ui.small}>{t('Subcategoria preferida: {0}', t(opening.subcategory))}</Text> : null;
}

function OpeningCard({ opening, banner, marketContext, showTitle, onLayout, apply, visit, edit, saved }: {
  opening: Opening; banner?: string | null; marketContext: boolean; showTitle: boolean; onLayout?: ViewProps['onLayout'];
  apply: () => void; visit: () => void; edit: () => void; saved: () => void;
}) {
  const acceptingApplications = acceptsApplications(opening);
  const declined = !opening.owned && !opening.application_pending && opening.application_declined;
  const canManage = opening.owned && !opening.removed && !opening.ended && opening.state !== 'filled';
  const canApply = acceptingApplications && !opening.owned && opening.can_apply && !opening.application_pending;
  const canEdit = canManage && !opening.canceled;
  const day = opening.matched_day ?? opening.day;
  const canceled = opening.canceled && !opening.recurring;
  const status = opening.removed ? 'Removida' : canceled ? 'Cancelada' : opening.ended ? 'Encerrada' : opening.state === 'filled' ? 'Preenchida' : opening.state === 'open' ? 'Aberta' : 'Fechada';
  const badge = <StatusTag warning={canceled || opening.removed}>{t(status)}</StatusTag>;

  return <Panel onLayout={onLayout}>
    {marketContext ? badge : <View style={participationStyles.openingCover}>
      {banner ? <Image source={{ uri: photoUri(banner) }} resizeMode="cover" style={participationStyles.openingImage} /> :
        <View style={[participationStyles.openingImage, participationStyles.openingPlaceholder]}><View style={participationStyles.openingIcon}>
          <Icon name={opening.category === 'any' ? 'shape-outline' : categoryIcons[opening.category]} size={34} tint={color.green} />
        </View></View>}
      <View pointerEvents="none" style={participationStyles.openingBadge}>{badge}</View>
    </View>}

    {showTitle && <Text accessibilityRole="header" style={ui.sectionTitle}>
      {opening.title || (marketContext ? t('Vaga para expositor') : opening.market)}
    </Text>}
    <CategoryTags values={[opening.category]} />
    <OpeningSubcategoryTags opening={opening} />
    {opening.category === 'other' && <Text style={ui.small}>{t('Aceita qualquer categoria de expositor.')}</Text>}
    {!marketContext && <ProfileSummary item={opening.market_profile} distance={opening.distance} showCategories={false} showInstagram={false} />}

    <View style={participationStyles.entrySection}>
      <Text style={ui.body}>{weekday(day)} · {dateAndTime(day, opening.matched_starts ?? opening.starts, opening.matched_ends ?? opening.ends)}</Text>
      <Text style={ui.body}>{feeLabel(opening.fee_cents, opening.fee_frequency, opening.market_profile?.city)}</Text>
      {!!opening.subcategory && opening.spots_remaining != null && <Text style={ui.body}>
        {opening.spots_remaining === 1 ? t('1 vaga disponível nesta data') : t('{0} vagas disponíveis nesta data', opening.spots_remaining)}
      </Text>}
      {!!opening.note && <Text style={ui.body}>{opening.note}</Text>}
      {opening.recurring && <Text style={circuit.tag}>{t('Escolha as datas em que deseja participar')}</Text>}
      {opening.selected_days.length > 1 && <Text style={ui.body}>{opening.selected_days.map(displayDate).join(' · ')}</Text>}
      <PendingApprovalTag count={opening.pending_approvals} />
      {canceled && <Text style={ui.small}>{t('Data da feira cancelada')}</Text>}
      {!opening.owned && opening.application_pending && <StatusTag>{t('Aguardando aprovação')}</StatusTag>}
      {declined && <StatusTag warning>{t('Inscrição recusada')}</StatusTag>}
      {acceptingApplications && !opening.owned && !opening.application_pending && !opening.can_apply &&
        (opening.application_category_mismatch && opening.category !== 'any' && opening.category !== 'other'
          ? <ErrorText>{openingCategoryMismatchMessage(opening.category)}</ErrorText>
          : <Text style={ui.small}>{opening.application_category_mismatch === false
            ? t('Nenhum dos seus negócios está disponível para esta vaga.')
            : t('Seus negócios não têm disponibilidade ou não atendem à categoria desta vaga.')}</Text>)}
    </View>

    {(canApply || canEdit || !marketContext) && <View style={participationStyles.openingActions}>
      {canApply && <Button style={participationStyles.openingAction} onPress={apply}>{t('Inscrever meu negócio')}</Button>}
      {canEdit && <Button style={participationStyles.openingAction} variant="secondary" onPress={edit}>{t('Editar anúncio')}</Button>}
      {!marketContext && <Button style={participationStyles.openingAction} variant="secondary" icon="storefront-outline" onPress={visit}>
        {t('Visitar feira')}
      </Button>}
    </View>}
    {canManage && <OpeningActions opening={opening} saved={saved} />}
  </Panel>;
}

function OpeningActions({ opening, saved }: { opening: Opening; saved: () => void }) {

  const [confirmRemove, setConfirmRemove] = useState(false);

  const [busy, setBusy] = useState(false);

  const [error, setError] = useState('');

  async function update(action: 'open' | 'close' | 'remove') {

    if (busy) return;

    setBusy(true);

    setError('');

    try { await api.setOpeningState(opening.id, action); saved(); }

    catch (failure) { setError(errorMessage(failure)); }

    finally { setBusy(false); }

  }

  return <>

    <ErrorText>{error}</ErrorText>

    {confirmRemove ? <>

      <Text style={ui.body}>{t('Remover esta vaga também cancela as inscrições e os convites pendentes.')}</Text>

      <Button variant="danger" busy={busy} onPress={() => void update('remove')}>{t('Confirmar remoção da vaga')}</Button>

      <Button variant="secondary" disabled={busy} onPress={() => setConfirmRemove(false)}>{t('Voltar')}</Button>

    </> : <View style={circuit.row}>

      {!opening.canceled && <Button variant="secondary" disabled={busy}

        onPress={() => void update(opening.state === 'open' ? 'close' : 'open')}>

        {opening.state === 'open' ? t('Fechar vaga') : t('Reabrir vaga')}

      </Button>}

      <Button variant="danger" disabled={busy} onPress={() => setConfirmRemove(true)}>{t('Remover anúncio')}</Button>

    </View>}

  </>;

}

export function StatusTag({ children, warning = false }: { children: string; warning?: boolean }) {

  return <Text style={[circuit.tag, {

    color: color.green, backgroundColor: color.light, alignSelf: 'flex-start', borderRadius: 10,

    paddingHorizontal: 10, paddingVertical: 6,

  }, warning && {

    alignSelf: "flex-start", color: color.danger, backgroundColor: color.dangerSurface, borderRadius: 8,

    paddingHorizontal: 10, paddingVertical: 6, textTransform: "uppercase",

  }]}>{children}</Text>;

}

export function PendingApprovalTag({ count }: { count: number }) {

  return count > 0 ? <Text style={[circuit.tag, {

    alignSelf: 'flex-start', backgroundColor: color.goldSurface, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6,

  }]}>{count === 1 ? t('1 aprovação pendente') : count + t(' aprovações pendentes')}</Text> : null;

}

function ParticipationCard({ items, saved, allowApproval, openVendor, marketContext, openListing, focusDay, expandHistory }: {

  items: Participation[]; saved: () => void; allowApproval: boolean; openVendor: (id: string) => void;
  marketContext?: boolean; openListing?: () => void; focusDay?: string; expandHistory?: boolean;

}) {

  const [manageDates, setManageDates] = useState(false);

  const [showHistory, setShowHistory] = useState(() => !!focusDay && items.some(date => date.day === focusDay && date.status === 'canceled'));
  const [showPendingDates, setShowPendingDates] = useState(() => items.some(item => item.date_selected));
  const [showContact, setShowContact] = useState(false);

  const [cancelAll, setCancelAll] = useState(false);

  const [cancelBusy, setCancelBusy] = useState(false);

  const [cancelError, setCancelError] = useState('');

  async function cancelSeries() {

    setCancelBusy(true);

    try { await api.cancelSeries(items[0].series_id, items[0].vendor_id); saved(); }

    catch(error) { setCancelError(errorMessage(error)); }

    finally { setCancelBusy(false); }

  }

  const item = items[0];

  const pending = items.filter(date => date.status === 'applied' || date.status === 'invited');

  const confirmed = items.filter(date => date.status === 'confirmed');
  const visibleConfirmed = confirmed.length === 1 || manageDates ? confirmed : confirmed.filter(date => date.day === focusDay);

  const history = items.filter(date => date.status === 'canceled' || date.status === 'withdrawn' || date.status === 'declined');

  const singleHistory = history.length === 1 && items.length === 1;

  return <Panel>

    <Pressable accessibilityRole="button" accessibilityLabel={t('Ver expositor {0}', item.vendor_profile.name)} onPress={() => openVendor(item.vendor_id)}>
      <ProfileSummary item={item.vendor_profile} />
    </Pressable>
    {item.organizer && <Button variant="secondary" icon="storefront-outline" onPress={() => openVendor(item.vendor_id)}>
      {t('Ver perfil do expositor')}
    </Button>}

    {item.opening_title && item.opening_title !== item.market && <Text style={ui.label}>
      {item.invite_only ? t('Convite particular') : item.opening_title}
    </Text>}

    {!marketContext && <Text style={ui.body}>{item.market}</Text>}

    {((item.recurring && !item.date_selected) || items.length > 1 || item.scope_days.length > 1) &&

      <Text style={ui.label}>{item.recurring && items.some(date => !date.date_selected) ? t('Participação recorrente') : t('Participação em várias datas')}</Text>}

    {(showPendingDates ? pending : pending.slice(0, 1)).map(date => <View key={date.id} style={participationStyles.entrySection}>

      <StatusTag>{date.date_change === 'added' ? t('Convite para nova data') :

        date.date_change === 'updated' ? t('Data alterada · nova confirmação') : t(statuses[date.status])}</StatusTag>

      <Text style={ui.body}>{dateAndTime(date.day, date.starts, date.ends)}</Text>

      {date.scope_days.length > 1 && <>

        <Text style={ui.label}>{date.scope_days.length}{' ' + t('datas incluídas nesta confirmação')}</Text>

        <DatesSummary dates={date.scope_days} />

      </>}

      {!!date.note && <Text style={ui.body}>{date.note}</Text>}

      <EntryActions item={date} saved={saved} allowApproval={allowApproval} />

    </View>)}
    {pending.length > 1 && <Button variant="secondary" onPress={() => setShowPendingDates(value => !value)}>
      {showPendingDates ? t('Mostrar menos datas pendentes') : t('Ver mais {0} datas pendentes', pending.length - 1)}
    </Button>}

    {!!item.contact_phone && <>
      <Button variant="secondary" icon="chat-outline" onPress={() => setShowContact(value => !value)}>{showContact ? t('Ocultar contato') : t('Contato do participante')}</Button>
      {showContact && <Button variant="secondary" social="whatsapp" onPress={() => openUrl('https://wa.me/' + item.contact_phone)}>{t('Falar no WhatsApp')}</Button>}
    </>}

    {confirmed.length > 0 && <StatusTag>{confirmed.length === 1 ? t('Confirmada') : confirmed.length + t(' datas confirmadas')}</StatusTag>}

    {((confirmed.length > 1 && manageDates) ||
      (confirmed.length === 1 && confirmed[0].recurring && !confirmed[0].date_selected)) && <>

      <Button variant="danger" onPress={() => setCancelAll(true)}>{t('Cancelar todas as participações')}</Button>

      {cancelAll && <>

        <Text style={ui.body}>{t('Cancelar todas as próximas datas deste negócio nesta vaga?')}</Text>

        <ErrorText>{cancelError}</ErrorText>

        <Button variant="danger" busy={cancelBusy} onPress={() => void cancelSeries()}>{t('Confirmar cancelamento de todas')}</Button>

        <Button variant="secondary" onPress={() => setCancelAll(false)}>{t('Voltar')}</Button>

      </>}

    </>}

    {confirmed.length > 1 && <DatesSummary dates={confirmed.map(date => date.day)} />}

    {confirmed.length > 1 && <Button variant="secondary" onPress={() => setManageDates(value => !value)}>

      {manageDates ? t('Ocultar detalhes das datas') : t('Gerenciar datas')}

    </Button>}

    {visibleConfirmed.map(date => <View key={date.id} style={participationStyles.entrySection}>

      <Text style={ui.label}>{displayDate(date.day)}</Text>

      {!!date.decision_note && <Text style={ui.body}>{date.decision_note}</Text>}

      <EntryActions item={date} saved={saved} allowApproval={allowApproval} />

    </View>)}

    {history.length > 0 && !singleHistory && !expandHistory && <Button variant="secondary" onPress={() => setShowHistory(value => !value)}>

      {showHistory ? t('Ocultar histórico') : t('Ver histórico (') + history.length + ')'}

    </Button>}

    {(singleHistory || expandHistory || showHistory) && history.map(date => <View key={date.id} style={circuit.row}>

      <Text style={ui.small}>{displayDate(date.day)}</Text>

      <StatusTag warning={date.status === 'canceled' || date.status === 'withdrawn' || date.canceled}>{t(statuses[date.status])}</StatusTag>

      {!!date.decision_note && <Text style={ui.small}>{date.decision_note}</Text>}

    </View>)}

    {openListing && !item.invite_only && <Button variant="secondary" onPress={openListing}>{t('Ver vaga')}</Button>}

  </Panel>;

}

function DatesSummary({ dates }: { dates: string[] }) {

  const [expanded, setExpanded] = useState(false);

  return <>

    <Text style={ui.body}>{(expanded ? dates : dates.slice(0, 4)).map(displayDate).join(' · ')}</Text>

    {dates.length > 4 && <Button variant="secondary" onPress={() => setExpanded(value => !value)}>

      {expanded ? t('Ver menos datas') : t('Ver todas as datas')}

    </Button>}

  </>;

}

function EntryActions({ item, saved, allowApproval }: { item: Participation; saved: () => void; allowApproval: boolean }) {

  const [decision, setDecision] = useState<'confirm' | 'decline' | 'withdraw'>();

  const [note, setNote] = useState('');

  const [busy, setBusy] = useState(false);

  const [error, setError] = useState('');

  const review = !item.canceled && !item.ended &&

    ((item.status === 'applied' && item.organizer) || (item.status === 'invited' && item.applicant));

  const withdraw = !item.canceled && !item.ended &&

    ((item.status === 'invited' && item.organizer) || (item.status === 'applied' && item.applicant) || item.status === 'confirmed');

  async function submit() {

    if (!decision) return;

    setBusy(true); setError('');

    try { await api.decide(item.id, decision, note.trim()); setDecision(undefined); saved(); }

    catch (failure) { setError(errorMessage(failure)); }

    finally { setBusy(false); }

  }

  return <>

    {item.status === 'invited' && item.date_change && <Text style={ui.small}>

      {item.applicant ? t('Aceite o convite para confirmar esta data no seu calendário.') : t('Aguardando a confirmação do expositor.')}

    </Text>}

    {!decision && (review || withdraw) && <View style={circuit.row}>

      {review && <>

        {allowApproval && <Button onPress={() => setDecision('confirm')}>{item.status === 'invited' ? t('Aceitar convite') : t('Aprovar inscrição')}</Button>}

        <Button variant="secondary" onPress={() => setDecision('decline')}>{t('Recusar')}</Button>

      </>}

      {withdraw && <Button variant="danger" onPress={() => setDecision('withdraw')}>

        {item.status === 'confirmed' ? (item.applicant ? t('Cancelar minha participação') : t('Cancelar participação')) :

          item.applicant ? t('Retirar minha inscrição') : t('Retirar convite')}

      </Button>}

    </View>}

    {decision && <Sheet title={decision === 'confirm' ? t('Confirmar participação') : decision === 'decline' ? t('Recusar inscrição') : t('Cancelar participação')} onClose={() => { if (!busy) setDecision(undefined); }}>

      {decision === 'confirm' && item.scope_days.length > 1 &&

        <Text style={ui.body}>{t('A confirmação inclui') + ' '}{item.scope_days.length}{' ' + t('datas desta feira.')}</Text>}

      {decision === 'withdraw' && item.applicant && <Text style={ui.body}>{item.status === 'confirmed'

        ? t('Seu negócio sairá da lista pública de expositores desta data.')

        : t('Sua inscrição será retirada desta vaga.')}</Text>}

      <Field icon="note-text-outline" label={t('Observação da decisão (opcional)')} value={note} maxLength={600} onChangeText={setNote} />

      <FormActions busy={busy} error={error} label={

        decision === 'confirm' ? t('Confirmar participação') : decision === 'decline' ? t('Confirmar recusa') :

          item.status === 'confirmed' ? t('Confirmar cancelamento') : t('Confirmar retirada')

      } onSave={() => void submit()} onCancel={() => setDecision(undefined)} />

    </Sheet>}

  </>;

}

export type ApplicationReceipt = {
  marketId: string;
  listings: { id: string; name: string; dates: string[] }[];
};

export function ApplicationSent({ receipt, viewApplication }: {
  receipt: ApplicationReceipt; viewApplication: () => void;
}) {
  return <Panel>
    <StatusTag>{t('Análise pendente')}</StatusTag>
    {receipt.listings.map(listing => <View key={listing.id} style={participationStyles.entrySection}>
      <Text style={ui.label}>{listing.name}</Text>
      <Text style={ui.body}>{listing.dates.map(displayDate).join(' · ')}</Text>
    </View>)}
    <Button onPress={viewApplication}>{t('Ver minha inscrição')}</Button>
  </Panel>;
}

function useRecurringOpeningDates(openingId: string, vendorId: string, recurring: boolean) {
  const load = useCallback((signal: AbortSignal) => api.recurringOpeningDates(openingId, vendorId, signal), [openingId, vendorId]);
  return useResource(load, 0, recurring && !!vendorId);
}

export function ListingApplicationForm({ opening: initialOpening, cancel, done, renderPage }: {
  opening: Opening; cancel: () => void; done: (receipt: ApplicationReceipt) => void; renderPage: RenderPage;
}) {
  const [chosenVendor, setChosenVendor] = useState('');
  const [chosen, setChosen] = useState(initialOpening.recurring ? [] : [initialOpening.id]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!busy) cancel();
      return true;
    });
    return () => listener.remove();
  }, [busy, cancel]);

  const loadOpening = useCallback(async (signal: AbortSignal) => {
    const result = await api.dashboard({ section: 'openings', marketId: initialOpening.market_id,
      openingId: initialOpening.id, signal });
    const target = result.openings.find(item => item.id === initialOpening.id);
    if (target) return target;
    // Older servers return a targeted opening only to vendors with application history.
    const listings = await api.dashboard({ section: 'openings', marketId: initialOpening.market_id,
      category: initialOpening.category, signal });
    return listings.openings.find(item => item.id === initialOpening.id) ?? null;
  }, [initialOpening.category, initialOpening.id, initialOpening.market_id]);
  const openingCheck = useResource(loadOpening);
  const verifiedOpening = openingCheck.value;
  const opening = verifiedOpening ?? initialOpening;
  const canApply = !!verifiedOpening && acceptsApplications(verifiedOpening)
    && verifiedOpening.can_apply && !verifiedOpening.application_pending;

  const loadVendors = useCallback(async (signal: AbortSignal) => (await api.mine(signal)).vendors, []);
  const vendors = useResource(loadVendors, 0, canApply || opening.recurring);
  const matches = (vendors.value ?? []).filter(item => opening.eligible_vendor_ids.includes(item.id)
    || (opening.recurring && initialOpening.eligible_vendor_ids.includes(item.id)));
  const vendor = matches.some(item => item.id === chosenVendor) ? chosenVendor : matches.length === 1 ? matches[0].id : '';

  const loadListings = useCallback((signal: AbortSignal) => api.dashboard({
    section: 'openings', marketId: opening.market_id, category: opening.category, signal,
  }), [opening.market_id, opening.category]);
  const listings = useResource(loadListings, 0, canApply && !opening.recurring);
  const related = (listings.value?.openings ?? []).filter(item => !item.recurring
    && item.id !== opening.id && item.market_id === opening.market_id && item.category === opening.category
    && acceptsApplications(item) && !item.application_pending
    && (vendor ? item.eligible_vendor_ids.includes(vendor) : item.can_apply));
  const choices = canApply && matches.length > 0 ? [opening, ...related] : [];

  const seriesDates = useRecurringOpeningDates(initialOpening.id, vendor, opening.recurring);
  const selected = opening.recurring
    ? chosen.filter(id => seriesDates.value?.some(date => date.id === id && !date.unavailable))
    : chosen.filter(id => choices.some(item => item.id === id));
  const needsSelectionUpdate = (opening.recurring ? !!seriesDates.value : !!listings.value) && chosen.length !== selected.length;

  function toggleDate(id: string) {
    setChosen(current => current.includes(id) ? current.filter(choice => choice !== id)
      : current.length < 30 ? [...current, id] : current);
  }

  async function submit() {
    if (!vendor || !canApply || !selected.length || needsSelectionUpdate || busy) return;
    setBusy(true);
    setError('');
    try {
      let receiptListings: ApplicationReceipt['listings'];
      if (opening.recurring) {
        receiptListings = [{ id: opening.id, name: opening.title || opening.market,
          dates: (seriesDates.value ?? []).filter(date => selected.includes(date.id)).map(date => date.day) }];
        await api.sendRecurringApplication(opening.id, vendor, selected, note.trim());
      } else {
        receiptListings = choices.filter(item => selected.includes(item.id)).map(item => ({
          id: item.id, name: item.title || item.market, dates: item.selected_days.length ? item.selected_days : [item.day],
        }));
        await api.send(selected, vendor, false, note.trim());
      }
      done({ marketId: opening.market_id, listings: receiptListings });
    } catch (failure) {
      setError(errorMessage(failure));
      if (opening.recurring) seriesDates.reload();
      else {
        openingCheck.reload();
        listings.reload();
      }
    } finally { setBusy(false); }
  }

  const showForm = opening.recurring ? !!vendor : canApply || !!error;
  return renderPage(<>
    <Text style={ui.label}>{t('Feira')}</Text>
    <Text style={ui.sectionTitle}>{opening.market}</Text>
    {opening.title && opening.title !== opening.market && <Text style={ui.label}>{opening.title}</Text>}
    <CategoryTags values={[opening.category]} />
    {opening.category === 'other' && <Text style={ui.small}>{t('Aceita qualquer categoria de expositor.')}</Text>}
    <NetworkState {...openingCheck} retry={openingCheck.reload} />
    {verifiedOpening?.application_declined && !verifiedOpening.application_pending && <StatusTag warning>{t('Inscrição recusada')}</StatusTag>}
    {!error && (verifiedOpening === null || (verifiedOpening && !canApply)) &&
      <Text style={ui.body}>{t(verifiedOpening?.application_pending ? 'Aguardando aprovação' : 'Vaga indisponível.')}</Text>}
    <NetworkState {...vendors} retry={vendors.reload} />
    {matches.map(item => <Chip key={item.id} label={item.name + ' · ' + cityLabel(item.city)}
      selected={vendor === item.id} disabled={busy} onPress={() => {
        setChosenVendor(item.id);
        if (opening.recurring && vendor !== item.id) setChosen([]);
      }} />)}
    {vendors.value && !matches.length && <Text style={ui.body}>{t('Nenhum expositor disponível nesta categoria e data.')}</Text>}
    {showForm && <>
      <SectionHeading>{t(opening.recurring ? 'Selecione as datas' : 'Selecione as vagas')}</SectionHeading>
      {opening.recurring ? <>
        <NetworkState {...seriesDates} retry={seriesDates.reload} />
        {seriesDates.value?.length === 0 && <Text style={ui.body}>{t('Nenhuma data restante para esta vaga.')}</Text>}
        {seriesDates.value?.map(date => <View key={date.id}>
          <Chip label={dateAndTime(date.day, date.starts, date.ends)} selected={chosen.includes(date.id)}
            disabled={busy || (!!date.unavailable && !chosen.includes(date.id))} onPress={() => toggleDate(date.id)} />
          {date.unavailable && <Text style={ui.small}>{errorMessage({ message: date.unavailable })}</Text>}
        </View>)}
      </> : <>
        <NetworkState {...listings} retry={listings.reload} />
        <View style={circuit.row}>{choices.map(item =>
          <Chip key={item.id} label={(item.title ? item.title + ' · ' : '') + (item.selected_days.length > 1
            ? item.selected_days.map(displayDate).join(' · ') : dateAndTime(item.day, item.starts, item.ends))
            + ' · ' + feeLabel(item.fee_cents, item.fee_frequency, item.market_profile?.city)}
            selected={selected.includes(item.id)} disabled={busy} onPress={() => toggleDate(item.id)} />)}
        </View>
      </>}
      {needsSelectionUpdate && <>
        <ErrorText>{t('Desmarque as datas indisponíveis para enviar a inscrição.')}</ErrorText>
        <Button variant="secondary" onPress={() => setChosen(selected)}>{t('Desmarcar datas indisponíveis')}</Button>
      </>}
      <Field testID="listing-application-note" icon="note-text-outline" label={t('Observação (opcional)')}
        value={note} onChangeText={setNote} maxLength={600} multiline />
      <Button busy={busy} disabled={!vendor || !canApply || !selected.length || needsSelectionUpdate}
        onPress={() => void submit()}>{t('Enviar inscrição')}</Button>
    </>}
    <ErrorText>{error}</ErrorText>
  </>, { title: t('Inscrever negócio'), back: { onPress: cancel, disabled: busy } });
}

export function OpeningEditor({ date, marketId, marketName, marketCity, existing, done, cancel, specificDateOnly = false, initialCategory }: {

  date: Pick<MarketDate, 'id' | 'day'>; marketId: string; marketName: string; marketCity?: City; existing?: Opening; done: () => void; cancel: () => void; specificDateOnly?: boolean;
  initialCategory?: OpeningCategory;

}) {

  const [title, setTitle] = useState(existing?.title ?? existing?.market ?? '');

  const [category, setCategory] = useState<OpeningCategory>(existing?.category ?? initialCategory ?? 'food');

  const [recurring, setRecurring] = useState(existing?.recurring ?? !specificDateOnly);

  const [selected, setSelected] = useState(existing?.selected_dates ?? [date.id]);

  const [feeInput, setFee] = useState<string>();

  const [note, setNote] = useState(existing?.note ?? '');

  const [frequency,setFrequency] = useState(existing?.fee_frequency ?? 'na');

  const [busy, setBusy] = useState(false);

  const [error, setError] = useState('');

  const load = useCallback((signal: AbortSignal) => api.marketManagement(marketId, signal), [marketId]);

  const market = useResource(load);

  const country = cityCountry(market.value?.city ?? marketCity ?? existing?.market_profile?.city);
  const fee = feeInput ?? formatPriceInput(existing?.fee_cents, country);
  const marketDates = market.value?.dates ?? [];
  const anchor = marketDates.find(item => item.id === date.id);
  const available = marketDates.filter(item => !item.canceled && !item.ended && (!existing || item.day >= date.day));

  const dates = available.filter(item => selected.includes(item.id));

  async function save() {

    if (title.trim().length < 2) return setError(errorMessage({ message: 'invalid_opening_title' }));

    const parsed = fee.trim() ? parsePrice(fee, country) : null;

    if (fee.trim() && parsed == null) return setError(t(country === 'US' ? 'Informe uma taxa válida em dólares.' : 'Informe uma taxa válida em reais.'));

    setBusy(true); setError('');

    try {

      if ((recurring || existing) && anchor?.ended) {
        setError(errorMessage({ message: 'opening_date_ended' }));
        return;
      }

      if (!recurring && !dates.length) { setError(t('Selecione pelo menos uma data da feira.')); return; }

      await api.saveOpening(recurring ? date.id : dates[0].id, existing?.id ?? null, title.trim(), category,

        parsed, note, existing?.closed ?? false, recurring, recurring ? null : dates.map(item => item.id), frequency);

      done();

    }

    catch (failure) {
      // Older servers report an ended date as invalid_opening.
      const code = failure && typeof failure === 'object' && 'message' in failure ? failure.message : undefined;
      setError(errorMessage(code === 'invalid_opening' ? { message: 'opening_date_ended' } : failure));
      if (code === 'opening_date_ended' || code === 'invalid_opening_dates') market.reload();
    }

    finally { setBusy(false); }

  }

  return <>


    <Text style={ui.sectionTitle}>{marketName}</Text>

    {market.value && <Text style={ui.body}>{cityLabel(market.value.city)}</Text>}

    <Field icon="format-title" label={t('Título da vaga')} value={title} onChangeText={setTitle} maxLength={100}

      placeholder={t('Ex.: Barraca de comidas para a feira de sábado')} />

    {existing?.subcategory ? <>
      <CategoryTags values={[category]} />
      <OpeningSubcategoryTags opening={existing} />
    </> : <CategoryField optional allLabel={t('Qualquer categoria')} value={category === 'any' ? undefined : category}
      onChange={value => setCategory(value ?? 'any')} />}
    {category === 'other' && <Text style={ui.small}>{t('Aceita qualquer categoria de expositor.')}</Text>}

    <SectionHeading>{t('Datas')}</SectionHeading>
    <View style={circuit.row}>

      <Chip label={t('Recorrente')} selected={recurring} onPress={() => setRecurring(true)} />

      <Chip label={t('Datas específicas')} selected={!recurring} onPress={() => setRecurring(false)} />

    </View>

    {recurring ? <Text style={ui.body}>
      {t('A vaga será oferecida nas datas da feira a partir de {0}. Os expositores podem se inscrever em cada data separadamente.', displayDate(date.day))}
    </Text> :

      <>

        <NetworkState {...market} retry={market.reload} />

        <View style={circuit.row}>{available.map(item => <Chip key={item.id}

          label={dateAndTime(item.day, item.starts, item.ends)} selected={selected.includes(item.id)}

          onPress={() => {

            if (existing && item.id === date.id) return;

            setSelected(value => value.includes(item.id) ? value.filter(id => id !== item.id) : [...value, item.id]);

          }} />)}</View>

      </>}

    <SectionHeading>{t('Taxa de participação')}</SectionHeading>
    <Text style={ui.label}>{t('Frequência da taxa')}</Text>

    <View style={circuit.row}>{[{id:'occurrence',name:t('Por ocorrência')},{id:'monthly',name:t('Mensal')},{id:'na',name:t('Não se aplica')}].map(option =>

      <Chip key={option.id} label={option.name} selected={frequency===option.id} onPress={() => setFrequency(option.id)} />)}</View>

    <ParticipationFeeField country={country} value={fee} onChangeText={setFee} />

    <SectionHeading>{t('Informações adicionais')}</SectionHeading>
    <Field icon="note-text-outline" label={t('Observação (opcional)')} value={note} onChangeText={setNote} maxLength={600} multiline />

    <FormActions busy={busy} error={error} onSave={() => void save()} onCancel={cancel} />

  </>;

}

const participationStyles = StyleSheet.create({
  detailSummary: { gap: 6 },
  confirmationRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 12, backgroundColor: '#E7F6ED' },
  confirmationTitle: { flex: 1, color: '#137A42' },
  entrySection: { gap: 10, paddingTop: 14, borderTopWidth: 1, borderTopColor: color.border },
  openingCover: { position: 'relative', overflow: 'hidden', borderRadius: 18 },
  openingBadge: { position: 'absolute', top: 10, left: 10 },
  openingImage: { width: '100%', height: 176, borderRadius: 18, backgroundColor: color.light },
  openingPlaceholder: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#DCE9FF' },
  openingIcon: { width: 68, height: 68, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.82)', alignItems: 'center', justifyContent: 'center' },
  openingActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  openingAction: { flexGrow: 1, flexBasis: 150, minWidth: 0, paddingHorizontal: 12 },
});

