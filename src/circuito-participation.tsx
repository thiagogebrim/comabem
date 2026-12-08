import { displayDate, locale, t } from './circuito-language';
import { useDefaultCity } from './circuito-preferences';
import { useCoverWindow, useMarketCovers } from './discovery-covers';
import { useCallback, useEffect, useState } from 'react';

import { BackHandler, Image, Pressable, StyleSheet, Text, View, type ViewProps } from 'react-native';

import { api, categories, errorMessage, type Category, type MarketDate, type Opening, type OpeningCategory, type Participation,

  type ParticipationFilter } from './circuito-api';

import { CardList, categoryIcons, CategoryField, CategoryTags, CityField, dateAndTime, feeLabel, FormActions, NetworkState, openUrl, Panel, ProfileSummary, RatingSummary, styles as circuit,

  today, usePagedResource, useResource, type RenderPage } from './circuito-ui';

import { addDays, DateField } from './calendar';
import { CategoryTiles } from './circuito-categories';

import { cityCountry, cityDisplayName, cityLabel, parsePrice, photoUri, type City } from './model';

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

export function ParticipationHub({ marketId, initialSection = 'entries', listingId, listingDay, vendorMode, revision,
  editOpening, openVendor, openMarket, applyOpening, onChange, addVendor, renderPage }: {

  marketId?: string; initialSection?: 'openings' | 'entries'; revision: number;

  listingId?: string; listingDay?: string;

  openMarket: (id: string) => void; vendorMode: boolean; openVendor: (id: string) => void;

  editOpening: (opening: Opening) => void; applyOpening: (opening: Opening) => void; onChange: () => void;
  addVendor: () => void; renderPage: RenderPage;

}) {

  const [page, setPage] = useState(0);
  const fromAgenda = vendorMode && !!listingId && initialSection === 'entries';
  const [detailTab, setDetailTab] = useState<'details' | 'applications' | undefined>(fromAgenda ? 'applications' : undefined);
  const [applicationFilter, setApplicationFilter] = useState<'pending' | 'confirmed' | 'all'>(fromAgenda ? 'all' : 'pending');
  const [categoryFilter, setCategoryFilter] = useState<Category>();
  const [choosingCategory, setChoosingCategory] = useState(false);

  const [requestedSection, setSection] = useState(initialSection);

  const defaultCity = useDefaultCity();
  const [range, setRange] = useState(() => {
    const start = marketId ? '' : today(defaultCity);
    return { start, end: defaultEndDate(start) };
  });

  const [statusFilter, setStatusFilter] = useState<ParticipationFilter | undefined>('open');


  const [cityOverride, setCityOverride] = useState<{ city?: City; defaultCity?: City }>();
  const filterCity = cityOverride && cityOverride.defaultCity?.id === defaultCity?.id
    && cityOverride.defaultCity?.dfRegionId === defaultCity?.dfRegionId ? cityOverride.city : defaultCity;
  function setFilterCity(city?: City) { setCityOverride({ city, defaultCity }); }
  const [filterMarket, setFilterMarket] = useState<string | null>();
  const [choosingMarket, setChoosingMarket] = useState(false);
  const [marketPickerUsed, setMarketPickerUsed] = useState(false);
  const needsMarketOptions = !listingId && !marketId && (!vendorMode || marketPickerUsed);
  const marketOptionsCity = vendorMode ? filterCity?.id : undefined;
  const marketOptionsRegion = vendorMode ? filterCity?.dfRegionId : undefined;
  const loadMarkets = useCallback((signal: AbortSignal) => needsMarketOptions
    ? api.listingMarkets(signal, marketOptionsCity, marketOptionsRegion) : Promise.resolve([]),
    [needsMarketOptions, marketOptionsCity, marketOptionsRegion]);
  const marketOptions = useResource(loadMarkets, revision);
  const defaultAdminMarket = !vendorMode && requestedSection === 'openings' ? marketOptions.value?.[0]?.id : undefined;
  const effectiveMarket = marketId ?? (filterMarket === undefined ? defaultAdminMarket : filterMarket ?? undefined);
  const [openingStatus, setOpeningStatus] = useState<'open' | 'closed'>('open');
  const allMarketsLabel = vendorMode && requestedSection === 'openings' && filterCity ? t('Todas as feiras em {0}', cityDisplayName(filterCity)) : t('Todas as feiras');
  const visibleMarkets = marketOptions.value ?? [];

  const entryStatus = !listingId && requestedSection === 'entries' ? statusFilter : undefined;

  const rangeReady = !!range.start && !!range.end;

  const searchByRange = requestedSection === 'openings' && vendorMode && rangeReady;

  const openingDay = listingDay ?? (searchByRange ? range.start : undefined);

  const openingEnd = searchByRange ? range.end : undefined;

  const activeCategory = !listingId && requestedSection === 'openings' ? categoryFilter : undefined;
  const marketAdsId = !listingId ? marketId : undefined;
  const loadMarketHeader = useCallback((signal: AbortSignal) => marketAdsId ? api.marketPage(marketAdsId, signal, true) : Promise.resolve(null), [marketAdsId]);
  const marketHeader = useResource(loadMarketHeader, revision);
  const cityId = !listingId && !marketId && vendorMode && requestedSection === 'openings' ? filterCity?.id : undefined;
  const dfRegionId = cityId != null ? filterCity?.dfRegionId : undefined;
  const load = useCallback((signal: AbortSignal) => api.dashboard({
    section: listingId ? 'both' : requestedSection, offset: page * 60, marketId: effectiveMarket,
    status: entryStatus, openingId: listingId, openingStatus, openingDay, openingEnd, cityId,
    category: activeCategory, dfRegionId, signal,
  }), [activeCategory, cityId, dfRegionId, effectiveMarket, entryStatus, listingId, openingDay, openingEnd, openingStatus, page, requestedSection]);

  const result = useResource(load, revision);

  const openings = result.value?.openings ?? [];

  const entries = result.value?.entries ?? [];
  const pendingEntries = entries.filter(item => item.status === 'applied' || item.status === 'invited');
  const activeDetailTab = detailTab ?? (pendingEntries.length > 0 ? 'applications' : 'details');
  const filteredEntries = !listingId || applicationFilter === 'all' ? entries : applicationFilter === 'pending' ? pendingEntries : entries.filter(item => item.status === 'confirmed');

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
  const minimumDay = today(marketHeader.value?.city ?? filterCity);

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
      {vendorMode && requestedSection === 'openings' && <CityField city={filterCity} optional onChange={city => { setFilterCity(city); setFilterMarket(undefined); setPage(0); }} />}
      <PickerField icon="storefront-outline" value={(marketOptions.value ?? []).find(item => item.id === effectiveMarket)?.name ?? allMarketsLabel}
        expanded={choosingMarket} onPress={() => { setMarketPickerUsed(true); setChoosingMarket(true); }} />
      {needsMarketOptions && !choosingMarket && !vendorMode && <NetworkState {...marketOptions} retry={marketOptions.reload} />}
      {choosingMarket && <Sheet title={t('Filtrar por feira')} onClose={() => setChoosingMarket(false)}>
        <NetworkState {...marketOptions} retry={marketOptions.reload} />
        <Button variant="secondary" onPress={() => { setFilterMarket(null); setChoosingMarket(false); setPage(0); }}>{allMarketsLabel}</Button>
        {visibleMarkets.map(item => <Button key={item.id} variant="secondary" onPress={() => { setFilterMarket(item.id); setChoosingMarket(false); setPage(0); }}>{item.name}</Button>)}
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
        setRange(current => ({ start, end: !current.end || !current.start || current.end === defaultEndDate(current.start) || current.end < start ? defaultEndDate(start) : current.end }));
        setPage(0);
      }} />
      <DateField label={t('Data final')} value={range.end} min={range.start || minimumDay}
        onChange={end => { setRange(current => ({ ...current, end })); setPage(0); }} />
      {marketId && (range.start || range.end) && <Button variant="secondary" onPress={() => {
        setRange({ start: '', end: '' });
        setPage(0);
      }}>{t('Limpar filtro de datas')}</Button>}
    </>}
    <NetworkState {...result} retry={result.reload} />
    {listingId && openings[0] && <View style={circuit.row}>
      <Chip label={t('Detalhes da vaga')} selected={activeDetailTab === 'details'} onPress={() => setDetailTab('details')} />
      <Chip label={t('Inscrições ({0})', new Set(entries.map(item => item.vendor_id)).size)} selected={activeDetailTab === 'applications'} onPress={() => setDetailTab('applications')} />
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

    {result.value && (listingId ? openings.length > 0 && activeDetailTab === 'applications' : section === 'entries') && <>

      <Text accessibilityRole="header" style={ui.sectionTitle}>{t('Inscrições')}</Text>
      {listingId && <View style={circuit.row}>
        <Chip label={t('Pendentes')} selected={applicationFilter === 'pending'} onPress={() => setApplicationFilter('pending')} />
        <Chip label={t('Confirmados')} selected={applicationFilter === 'confirmed'} onPress={() => setApplicationFilter('confirmed')} />
        <Chip label={t('Todas')} selected={applicationFilter === 'all'} onPress={() => setApplicationFilter('all')} />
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

      {filteredEntries.length === 0 && <Text style={ui.body}>{t('Nenhuma inscrição para este filtro.')}</Text>}

      <CardList>
        {[...groups].map(([key, items]) => <ParticipationCard key={key} items={items} saved={refresh} openVendor={openVendor}
          focusDay={fromAgenda ? listingDay : undefined}
          allowApproval={!listingId || (openings[0].state === 'open' && !openings[0].ended && !openings[0].removed)} />)}
      </CardList>

    </>}

    {result.value && (section !== 'openings' || showOpeningResults) && <>

      <View style={circuit.row}>

        {page > 0 && <Button variant="secondary" onPress={() => setPage(value => value - 1)}>{t('Página anterior')}</Button>}

        {(!listingId && section === 'openings' ? openings.length : groups.size) === 60 &&

          <Button variant="secondary" onPress={() => setPage(value => value + 1)}>{t('Próxima página')}</Button>}

      </View>

    </>}

  </>, { summary: listingId && openings[0] ? <View style={participationStyles.detailSummary}>
    <Text accessibilityRole="header" style={ui.sectionTitle}>{openings[0].title || openings[0].market}</Text>
    <Text style={ui.small}>{openings[0].market} · {displayDate(listingDay ?? openings[0].day)}</Text>
    <PendingApprovalTag count={openings[0].pending_approvals} />
  </View> : undefined });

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

function OpeningCard({ opening, banner, marketContext, showTitle, onLayout, apply, visit, edit, saved }: {
  opening: Opening; banner?: string | null; marketContext: boolean; showTitle: boolean; onLayout?: ViewProps['onLayout'];
  apply: () => void; visit: () => void; edit: () => void; saved: () => void;
}) {
  const acceptingApplications = opening.state === 'open' && !opening.canceled && !opening.removed && !opening.ended;
  const canManage = opening.owned && !opening.removed && !opening.ended && opening.state !== 'filled';
  const canApply = acceptingApplications && !opening.owned && opening.can_apply && !opening.application_pending;
  const canEdit = canManage && !opening.canceled;
  const day = opening.matched_day ?? opening.day;
  const status = opening.removed ? 'Removida' : opening.canceled ? 'Cancelada' : opening.state === 'filled' ? 'Preenchida' :
    opening.ended ? 'Encerrada' : opening.state === 'open' ? 'Aberta' : 'Fechada';
  const badge = <StatusTag warning={opening.canceled || opening.removed}>{t(status)}</StatusTag>;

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
    {!marketContext && <ProfileSummary item={opening.market_profile} showCategories={false} showInstagram={false} />}

    <View style={participationStyles.entrySection}>
      <Text style={ui.body}>{weekday(day)} · {dateAndTime(day, opening.matched_starts ?? opening.starts, opening.matched_ends ?? opening.ends)}</Text>
      <Text style={ui.body}>{feeLabel(opening.fee_cents, opening.fee_frequency, opening.market_profile?.city)}</Text>
      {!!opening.note && <Text style={ui.body}>{opening.note}</Text>}
      {opening.recurring && <Text style={circuit.tag}>{t('Todas as datas a partir desta')}</Text>}
      {opening.selected_days.length > 1 && <Text style={ui.body}>{opening.selected_days.map(displayDate).join(' · ')}</Text>}
      <PendingApprovalTag count={opening.pending_approvals} />
      {opening.canceled && <Text style={ui.small}>{t('Data da feira cancelada')}</Text>}
      {!opening.owned && opening.application_pending && <StatusTag>{t('Aguardando aprovação')}</StatusTag>}
      {acceptingApplications && !opening.owned && !opening.application_pending && !opening.can_apply &&
        <Text style={ui.small}>{t('Seus negócios não têm disponibilidade ou não atendem à categoria desta vaga.')}</Text>}
    </View>

    {(canApply || canEdit || !marketContext) && <View style={participationStyles.openingActions}>
      {canApply && <Button style={participationStyles.openingAction} onPress={apply}>{t('Inscrever meu negócio')}</Button>}
      {canEdit && <Button style={participationStyles.openingAction} variant="secondary" onPress={edit}>{t('Editar vaga')}</Button>}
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

      <Button variant="danger" disabled={busy} onPress={() => setConfirmRemove(true)}>{t('Remover vaga')}</Button>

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

function ParticipationCard({ items, saved, allowApproval, openVendor, marketContext, openListing, focusDay }: {

  items: Participation[]; saved: () => void; allowApproval: boolean; openVendor: (id: string) => void;
  marketContext?: boolean; openListing?: () => void; focusDay?: string;

}) {

  const [manageDates, setManageDates] = useState(false);

  const [showHistory, setShowHistory] = useState(() => !!focusDay && items.some(date => date.day === focusDay && date.status === 'canceled'));
  const [showPendingDates, setShowPendingDates] = useState(false);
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

    {item.opening_title && item.opening_title !== item.market && <Text style={ui.label}>{item.opening_title}</Text>}

    {!marketContext && <Text style={ui.body}>{item.market}</Text>}

    {(item.recurring || items.length > 1 || item.scope_days.length > 1) &&

      <Text style={ui.label}>{item.recurring ? t('Participação recorrente') : t('Participação em várias datas')}</Text>}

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

    {confirmed.length > 1 && manageDates && <>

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

    {history.length > 0 && !singleHistory && <Button variant="secondary" onPress={() => setShowHistory(value => !value)}>

      {showHistory ? t('Ocultar histórico') : t('Ver histórico (') + history.length + ')'}

    </Button>}

    {(singleHistory || showHistory) && history.map(date => <View key={date.id} style={circuit.row}>

      <Text style={ui.small}>{displayDate(date.day)}</Text>

      <StatusTag warning={date.status === 'canceled' || date.status === 'withdrawn' || date.canceled}>{t(statuses[date.status])}</StatusTag>

      {!!date.decision_note && <Text style={ui.small}>{date.decision_note}</Text>}

    </View>)}

    {openListing && <Button variant="secondary" onPress={openListing}>{t('Ver vaga')}</Button>}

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

export function ListingApplicationForm({ opening, cancel, done, renderPage }: {

  opening: Opening; cancel: () => void; done: () => void;
  renderPage: RenderPage;

}) {


  const [chosenVendor, setChosenVendor] = useState('');

  const [chosen, setChosen] = useState([opening.id]);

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

  const loadVendors = useCallback(async (signal: AbortSignal) => (await api.mine(signal)).vendors.filter(item => opening.eligible_vendor_ids.includes(item.id)),
    [opening.eligible_vendor_ids]);

  const vendors = useResource(loadVendors);

  const matches = vendors.value ?? [];

  const vendor = matches.some(item => item.id === chosenVendor) ? chosenVendor :

    matches.length === 1 ? matches[0].id : '';

  const loadDates = useCallback((signal: AbortSignal) => api.dashboard({
    section: 'openings', marketId: opening.market_id, category: opening.category, signal,
  }), [opening.market_id, opening.category]);

  const dates = useResource(loadDates);

  const related = (dates.value?.openings ?? []).filter(item => item.market_id === opening.market_id &&

    item.category === opening.category && (

      !item.application_pending && (vendor ? item.eligible_vendor_ids.includes(vendor) : item.can_apply)) && item.state === 'open');

  async function submit() {

    if (!vendor || !chosen.length || busy) return;

    setBusy(true); setError('');

    try { await api.send(chosen, vendor, false, note.trim()); done(); }

    catch (failure) { setError(errorMessage(failure)); }

    finally { setBusy(false); }

  }

  return renderPage(<>

    <Text style={ui.label}>{t('Feira')}</Text>

    <Text style={ui.sectionTitle}>{opening.market}</Text>

    {opening.title && opening.title !== opening.market && <Text style={ui.label}>{opening.title}</Text>}

    <CategoryTags values={[opening.category]} />

    <NetworkState {...vendors} retry={vendors.reload} />

    {vendors.value?.map(item => <Chip key={item.id} label={item.name + ' · ' + cityLabel(item.city)}

      selected={vendor === item.id} onPress={() => setChosenVendor(item.id)} />)}

    {vendors.value?.length === 0 && <Text style={ui.body}>{t('Nenhum expositor disponível nesta categoria e data.')}</Text>}

    {opening.recurring && <Text style={ui.label}>{t('Esta vaga inclui todas as datas já cadastradas a partir de') + ' '}{displayDate(opening.day)}.</Text>}

    <SectionHeading>{t('Selecione as vagas')}</SectionHeading>

    <NetworkState {...dates} retry={dates.reload} />

    <View style={circuit.row}>{(related.some(item => item.id === opening.id) ? related : [opening, ...related]).map(item =>

      <Chip key={item.id} label={(item.title ? item.title + ' · ' : '') + (item.selected_days.length > 1 ? item.selected_days.map(displayDate).join(' · ')

        : dateAndTime(item.day, item.starts, item.ends)) + ' · ' + feeLabel(item.fee_cents, item.fee_frequency, item.market_profile?.city) + (item.recurring ? t(' · Recorrente') : '')}

        selected={chosen.includes(item.id)} onPress={() => setChosen(value =>

          value.includes(item.id) ? value.filter(id => id !== item.id) : value.length < 30 ? [...value, item.id] : value)} />)}

    </View>

    <Field testID="listing-application-note" icon="note-text-outline" label={t('Observação (opcional)')}
      value={note} onChangeText={setNote} maxLength={600} multiline />

    <ErrorText>{error}</ErrorText>

    <Button busy={busy} disabled={!vendor || !chosen.length} onPress={() => void submit()}>{t('Enviar inscrição')}</Button>

  </>, { title: t('Inscrever negócio'), back: { onPress: cancel, disabled: busy } });

}

export function OpeningEditor({ date, marketId, marketName, existing, done, cancel, specificDateOnly = false, initialCategory }: {

  date: Pick<MarketDate, 'id' | 'day'>; marketId: string; marketName: string; existing?: Opening; done: () => void; cancel: () => void; specificDateOnly?: boolean;
  initialCategory?: OpeningCategory;

}) {

  const [title, setTitle] = useState(existing?.title ?? existing?.market ?? '');

  const [category, setCategory] = useState<OpeningCategory>(existing?.category ?? initialCategory ?? 'food');

  const [recurring, setRecurring] = useState(existing?.recurring ?? !specificDateOnly);

  const [selected, setSelected] = useState(existing?.selected_dates ?? [date.id]);

  const [fee, setFee] = useState(existing?.fee_cents != null ? (existing.fee_cents / 100).toFixed(2).replace('.', ',') : '');

  const [note, setNote] = useState(existing?.note ?? '');

  const [frequency,setFrequency] = useState(existing?.fee_frequency ?? 'na');

  const [busy, setBusy] = useState(false);

  const [error, setError] = useState('');

  const load = useCallback((signal: AbortSignal) => api.marketManagement(marketId, signal), [marketId]);

  const market = useResource(load);

  const marketDates = market.value?.dates ?? [];
  const anchor = marketDates.find(item => item.id === date.id);
  const available = marketDates.filter(item => !item.canceled && !item.ended && (!existing || item.day >= date.day));

  const dates = available.filter(item => selected.includes(item.id));

  async function save() {

    if (title.trim().length < 2) return setError(errorMessage({ message: 'invalid_opening_title' }));

    const parsed = fee.trim() ? parsePrice(fee) : null;

    if (fee.trim() && parsed == null) return setError(t('Informe uma taxa válida em reais.'));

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

    <CategoryField optional allLabel={t('Qualquer categoria')} value={category === 'any' ? undefined : category}

      onChange={value => setCategory(value ?? 'any')} />

    <SectionHeading>{t('Datas')}</SectionHeading>
    <View style={circuit.row}>

      <Chip label={t('Recorrente')} selected={recurring} onPress={() => setRecurring(true)} />

      <Chip label={t('Datas específicas')} selected={!recurring} onPress={() => setRecurring(false)} />

    </View>

    {recurring ? <Text style={ui.body}>{t('O expositor se compromete com todas as datas já cadastradas a partir de') + ' '}{displayDate(date.day)}.</Text> :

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

    <Field icon="cash" label={t(cityCountry(market.value?.city) === 'US' ? 'Taxa de participação (US$, opcional)' : 'Taxa de participação (R$, opcional)')} value={fee} onChangeText={setFee} inputMode="decimal" />

    <SectionHeading>{t('Informações adicionais')}</SectionHeading>
    <Field icon="note-text-outline" label={t('Observação (opcional)')} value={note} onChangeText={setNote} maxLength={600} multiline />

    <FormActions busy={busy} error={error} onSave={() => void save()} onCancel={cancel} />

  </>;

}

const participationStyles = StyleSheet.create({
  detailSummary: { gap: 6 },
  entrySection: { gap: 10, paddingTop: 14, borderTopWidth: 1, borderTopColor: color.border },
  openingCover: { position: 'relative', overflow: 'hidden', borderRadius: 18 },
  openingBadge: { position: 'absolute', top: 10, left: 10 },
  openingImage: { width: '100%', height: 176, borderRadius: 18, backgroundColor: color.light },
  openingPlaceholder: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#DCE9FF' },
  openingIcon: { width: 68, height: 68, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.82)', alignItems: 'center', justifyContent: 'center' },
  openingActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  openingAction: { flexGrow: 1, flexBasis: 150, minWidth: 0, paddingHorizontal: 12 },
});

