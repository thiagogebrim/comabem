import { useDefaultCity } from './circuito-preferences';
import { useCallback, useState } from 'react';

import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { api, errorMessage, type Category, type MarketDate, type Opening, type OpeningCategory, type Participation,

  type ParticipationFilter } from './circuito-api';

import { categoryIcons, CategoryField, CategoryTags, CityField, dateAndTime, feeLabel, FormActions, NetworkState, openUrl, Panel, ProfileSummary, RatingSummary, styles as circuit,

  today, useResource, type RenderPage } from './circuito-ui';

import { DateField } from './calendar';

import { cityLabel, displayDate, parsePrice, photoUri, type City } from './model';

import { Button, Chip, Empty, ErrorText, Field, Icon, IconButton, PickerField, SectionHeading, Sheet, color, styles as ui } from './ui';

const statuses: Record<Participation['status'], string> = {

  applied: 'Inscrição pendente', invited: 'Convite pendente', confirmed: 'Confirmada',

  declined: 'Recusada', canceled: 'Cancelada', withdrawn: 'Retirada',

};

const weekday = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', timeZone: 'UTC' });

function defaultEndDate(start: string) {
  if (!start) return '';
  const date = new Date(start + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + 30);
  return date.toISOString().slice(0, 10);
}

export async function loadOrganizerApplications(marketId?: string) {
  const applications = new Map<string, Participation>();
  for (let offset = 0; ; offset += 60) {
    const { entries } = await api.dashboard(offset, marketId, 'pending');
    const groups = new Set<string>();
    for (const entry of entries) {
      groups.add(entry.series_id + '/' + entry.vendor_id);
      if (entry.organizer && entry.status === 'applied' && !entry.ended && !entry.canceled) applications.set(entry.id, entry);
    }
    if (groups.size < 60) return [...applications.values()];
  }
}

export function OrganizerApprovals({ marketId, day, category, revision, onChange, openVendor, openListing }: {
  marketId: string; day: string; category?: OpeningCategory; revision: number; onChange: () => void;
  openVendor: (id: string) => void; openListing: (id: string) => void;
}) {
  const load = useCallback(() => loadOrganizerApplications(marketId), [marketId]);
  const result = useResource(load, revision);
  const entries = result.value?.filter(item =>
    (item.day === day || item.scope_days.includes(day)) && (!category || item.category === category));
  return <>
    <NetworkState {...result} retry={result.reload} />
    {entries?.length === 0 && <Text style={ui.body}>Nenhuma inscrição aguardando aprovação para esta data.</Text>}
    {entries?.map(item => <ParticipationCard key={item.id} items={[item]} saved={onChange} openVendor={openVendor}
      allowApproval marketContext openListing={() => openListing(item.series_id)} />)}
  </>;
}

export function ParticipationHub({ marketId, initialSection = 'entries', listingId, listingDay, vendorMode, revision, editOpening, openVendor, openMarket, onChange, addVendor, renderPage }: {

  marketId?: string; initialSection?: 'openings' | 'entries'; revision: number;

  listingId?: string; listingDay?: string;

  openMarket: (id: string) => void; vendorMode: boolean; openVendor: (id: string) => void;

  editOpening: (opening: Opening) => void; onChange: () => void; addVendor: () => void; renderPage: RenderPage;

}) {

  const [page, setPage] = useState(0);
  const fromAgenda = vendorMode && !!listingId && initialSection === 'entries';
  const [detailTab, setDetailTab] = useState<'details' | 'applications' | undefined>(fromAgenda ? 'applications' : undefined);
  const [applicationFilter, setApplicationFilter] = useState<'pending' | 'confirmed' | 'all'>(fromAgenda ? 'all' : 'pending');
  const [categoryFilter, setCategoryFilter] = useState<Category>();

  const [requestedSection, setSection] = useState(initialSection);

  const [range, setRange] = useState(() => { const start = marketId ? '' : today(); return { start, end: defaultEndDate(start) }; });

  const [statusFilter, setStatusFilter] = useState<ParticipationFilter | undefined>('open');

  const [selected, setSelected] = useState<{ opening: Opening }>();

  const defaultCity = useDefaultCity();
  const [cityOverride, setCityOverride] = useState<{ city?: City; defaultId?: number }>();
  const filterCity = cityOverride && cityOverride.defaultId === defaultCity?.id ? cityOverride.city : defaultCity;
  function setFilterCity(city?: City) { setCityOverride({ city, defaultId: defaultCity?.id }); }
  const [filterMarket, setFilterMarket] = useState<string | null>();
  const [choosingMarket, setChoosingMarket] = useState(false);
  const loadMarkets = useCallback(() => api.listingMarkets(), []);
  const marketOptions = useResource(loadMarkets, revision);
  const defaultAdminMarket = !vendorMode && requestedSection === 'openings' ? marketOptions.value?.[0]?.id : undefined;
  const effectiveMarket = marketId ?? (filterMarket === undefined ? defaultAdminMarket : filterMarket ?? undefined);
  const [openingStatus, setOpeningStatus] = useState<'open' | 'closed'>('open');
  const allMarketsLabel = vendorMode && requestedSection === 'openings' && filterCity ? `Todas as feiras em ${filterCity.name}` : 'Todas as feiras';
  const visibleMarkets = (marketOptions.value ?? []).filter(item => !vendorMode || !filterCity || item.city_id === filterCity.id);

  const entryStatus = !listingId && requestedSection === 'entries' ? statusFilter : undefined;

  const rangeReady = !!range.start && !!range.end;

  const searchByRange = requestedSection === 'openings' && vendorMode && rangeReady;

  const openingDay = listingDay ?? (searchByRange ? range.start : undefined);

  const openingEnd = searchByRange ? range.end : undefined;

  const activeCategory = !listingId && requestedSection === 'openings' ? categoryFilter : undefined;
  const marketAdsId = !listingId && requestedSection === 'openings' ? marketId : undefined;
  const loadMarketHeader = useCallback(() => marketAdsId ? api.market(marketAdsId) : Promise.resolve(null), [marketAdsId]);
  const marketHeader = useResource(loadMarketHeader, revision);
  const load = useCallback(() => api.dashboard(page * 60, effectiveMarket, entryStatus, listingId, openingStatus, openingDay, openingEnd, !listingId && !marketId && vendorMode && requestedSection === 'openings' ? filterCity?.id : undefined, activeCategory),

    [effectiveMarket, listingId, page, entryStatus, openingDay, openingEnd, filterCity?.id, marketId, vendorMode, requestedSection, openingStatus, activeCategory]);

  const result = useResource(load, revision);

  if (selected) return <BatchForm selected={selected} renderPage={renderPage} cancel={() => setSelected(undefined)} done={() => {

    setSelected(undefined); result.reload(); onChange();

  }} />;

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

  const canViewOpenings = result.value?.can_view_openings === true;

  const vendorMarketView = !!marketId && vendorMode;

  const section = canViewOpenings || !vendorMode ? requestedSection : 'entries';
  const marketAdsPage = !!marketAdsId && (section === 'openings' || !result.value);
  const marketProfile = marketHeader.value ?? openings[0]?.market_profile;
  const marketPhoto = marketProfile?.hero_photos?.[0] ?? marketProfile?.cover ?? marketProfile?.photos?.[0];

  const showOpeningResults = !vendorMode || !!marketId || rangeReady;

  const refresh = () => { result.reload(); onChange(); };

  function switchSection(next: typeof section) {

    setSection(next);

    setStatusFilter(vendorMode && next === 'entries' ? 'pending' : 'open');

    setPage(0);

  }

  function filterEntries(status?: ParticipationFilter) {

    setStatusFilter(status);

    setPage(0);

  }

  if (vendorMode && !listingId && result.value?.can_view_openings === false) return renderPage(<>
    <Empty title="Nenhum negócio cadastrado" body="Cadastre seu primeiro negócio para se inscrever nas feiras." />
    <Button icon="plus" onPress={addVendor}>Cadastrar expositor</Button>
  </>);

  return renderPage(<>

    {marketAdsPage && marketAdsId ? <Panel>
      {!!marketPhoto && <Image source={{ uri: photoUri(marketPhoto) }} resizeMode="cover" style={participationStyles.openingImage} />}
      {marketProfile ? <>
        <Text accessibilityRole="header" style={ui.sectionTitle}>{marketProfile.name}</Text>
        <RatingSummary value={marketProfile.rating} />
        <Text style={ui.small}>{cityLabel(marketProfile.city)}</Text>
      </> : <>
        <Text style={ui.label}>{marketOptions.value?.find(item => item.id === marketAdsId)?.name ?? 'Feira'}</Text>
        <NetworkState {...marketHeader} retry={marketHeader.reload} />
      </>}
    </Panel> : !listingId && marketId && <Text style={ui.body}>{marketOptions.value?.find(item => item.id === marketId)?.name}</Text>}

    {!listingId && vendorMode && !vendorMarketView && <View style={circuit.row}>

      <Chip label="Buscar vagas" selected={requestedSection === 'openings'} onPress={() => switchSection('openings')} />

      <Chip label="Minhas inscrições" selected={requestedSection === 'entries'} onPress={() => switchSection('entries')} />

    </View>}

    {!listingId && !marketId && <>
      <SectionHeading>Filtros</SectionHeading>
      {vendorMode && requestedSection === 'openings' && <CityField city={filterCity} optional onChange={city => { setFilterCity(city); setFilterMarket(undefined); setPage(0); }} />}
      <PickerField icon="storefront-outline" value={(marketOptions.value ?? []).find(item => item.id === effectiveMarket)?.name ?? allMarketsLabel}
        expanded={choosingMarket} onPress={() => setChoosingMarket(true)} />
      <NetworkState {...marketOptions} retry={marketOptions.reload} />
      {choosingMarket && <Sheet title="Filtrar por feira" onClose={() => setChoosingMarket(false)}>
        <Button variant="secondary" onPress={() => { setFilterMarket(null); setChoosingMarket(false); setPage(0); }}>{allMarketsLabel}</Button>
        {visibleMarkets.map(item => <Button key={item.id} variant="secondary" onPress={() => { setFilterMarket(item.id); setChoosingMarket(false); setPage(0); }}>{item.name}</Button>)}
      </Sheet>}
    </>}

    {!listingId && section === 'openings' && <CategoryField optional allLabel="Todas as categorias" value={categoryFilter}
      onChange={value => { setCategoryFilter(value); setPage(0); }} />}
    <NetworkState {...result} retry={result.reload} />
    {listingId && openings[0] && <>
      <View style={participationStyles.detailSummary}>
        <Text style={ui.sectionTitle}>{openings[0].title || openings[0].market}</Text>
        <Text style={ui.small}>{openings[0].market} · {displayDate(listingDay ?? openings[0].day)}</Text>
        <PendingApprovalTag count={openings[0].pending_approvals} />
      </View>
      <View style={circuit.row}>
        <Chip label="Detalhes da vaga" selected={activeDetailTab === 'details'} onPress={() => setDetailTab('details')} />
        <Chip label={`Inscrições (${new Set(entries.map(item => item.vendor_id)).size})`} selected={activeDetailTab === 'applications'} onPress={() => setDetailTab('applications')} />
      </View>
    </>}

    {!listingId && !vendorMode && section === 'openings' && <View style={circuit.row}>
      <Chip label="Abertos" selected={openingStatus === 'open'} onPress={() => { setOpeningStatus('open'); setPage(0); }} />
      <Chip label="Fechados" selected={openingStatus === 'closed'} onPress={() => { setOpeningStatus('closed'); setPage(0); }} />
    </View>}

    {result.value && (listingId ? activeDetailTab === 'details' : section === 'openings') && <>

      {!listingId && vendorMode && <>

        <Text style={ui.body}>{marketId ? 'Selecione as duas datas para filtrar os anúncios desta feira.' :

          'Selecione a data inicial e a data final para ver os anúncios.'}</Text>

        <DateField label="Data inicial" value={range.start} min={today()} onChange={start => {

          setRange(current => ({ start, end: !current.end || !current.start || current.end === defaultEndDate(current.start) || current.end < start ? defaultEndDate(start) : current.end }));

          setPage(0);

        }} />

        <DateField label="Data final" value={range.end} min={range.start || today()}

          onChange={end => { setRange(current => ({ ...current, end })); setPage(0); }} />

        {marketId && (range.start || range.end) && <Button variant="secondary" onPress={() => {

          setRange({ start: '', end: '' });

          setPage(0);

        }}>Limpar filtro de datas</Button>}

      </>}

      {showOpeningResults && openings.length === 0 && <Text style={ui.body}>{listingId ? 'Vaga indisponível.' :

        rangeReady ? 'Nenhum anúncio aberto no período selecionado.' :

        'Esta feira não está recebendo inscrições para novas vagas.'}</Text>}

      {showOpeningResults && openings.map(opening => {

        const canManage = opening.owned && !opening.removed && !opening.ended && opening.state !== 'filled';

        const day = opening.matched_day ?? opening.day;

        return <Panel key={opening.id}>

        {!marketAdsPage && (opening.market_profile.cover ? <Image source={{ uri: photoUri(opening.market_profile.cover) }} resizeMode="cover" style={participationStyles.openingImage} /> :
          <View style={participationStyles.openingPlaceholder}><View style={participationStyles.openingIcon}>
            <Icon name={opening.category === 'any' ? 'shape-outline' : categoryIcons[opening.category]} size={34} tint={color.green} />
          </View></View>)}

        {!listingId && <Text accessibilityRole="header" style={ui.sectionTitle}>{opening.title || (marketAdsPage ? 'Vaga para expositor' : opening.market)}</Text>}
        <CategoryTags values={[opening.category]} />

        {!marketAdsPage && <>
          <ProfileSummary item={opening.market_profile} showCategories={false} showInstagram={false} />
          <Button variant="secondary" icon="storefront-outline" onPress={() => openMarket(opening.market_id)}>Visitar feira</Button>
        </>}

        <Text style={ui.body}>{weekday.format(new Date(day + 'T00:00:00Z'))} · {dateAndTime(day,

          opening.matched_starts ?? opening.starts, opening.matched_ends ?? opening.ends)}</Text>

        <Text style={ui.body}>{feeLabel(opening.fee_cents, opening.fee_frequency)}</Text>

        {opening.note ? <Text style={ui.body}>{opening.note}</Text> : null}

        {opening.recurring && <Text style={circuit.tag}>Todas as datas a partir desta</Text>}

        {opening.selected_days.length > 1 && <Text style={ui.body}>{opening.selected_days.map(displayDate).join(' · ')}</Text>}

        <StatusTag warning={opening.canceled || opening.removed}>{opening.removed ? 'Removida' :

          opening.state === 'filled' ? 'Preenchida' : opening.ended ? 'Encerrada' : opening.state === 'open' ? 'Aberta' : 'Fechada'}</StatusTag>

        <PendingApprovalTag count={opening.pending_approvals} />

        {opening.canceled && <Text style={ui.small}>Data da feira cancelada</Text>}

        <View style={circuit.row}>

          {canManage && !opening.canceled && <Button variant="secondary" onPress={() => editOpening(opening)}>Editar vaga</Button>}

          {opening.state === 'open' && !opening.ended && !opening.removed &&

            !opening.owned && opening.can_apply && !opening.application_pending &&

            <Button onPress={() => setSelected({ opening })}>

              Inscrever meu negócio

            </Button>}

        </View>

        {!opening.owned && opening.application_pending && <StatusTag>Aguardando aprovação</StatusTag>}

        {!opening.owned && !opening.application_pending && !opening.can_apply &&

          <Text style={ui.small}>Seus negócios não têm disponibilidade ou não atendem à categoria desta vaga.</Text>}

        {canManage && <OpeningActions opening={opening} saved={refresh} />}

      </Panel>;

      })}

    </>}

    {result.value && (listingId ? openings.length > 0 && activeDetailTab === 'applications' : section === 'entries') && <>

      <Text accessibilityRole="header" style={ui.sectionTitle}>Inscrições</Text>
      {listingId && <View style={circuit.row}>
        <Chip label="Pendentes" selected={applicationFilter === 'pending'} onPress={() => setApplicationFilter('pending')} />
        <Chip label="Confirmados" selected={applicationFilter === 'confirmed'} onPress={() => setApplicationFilter('confirmed')} />
        <Chip label="Todas" selected={applicationFilter === 'all'} onPress={() => setApplicationFilter('all')} />
      </View>}

      {!listingId && <View style={circuit.row}>

        {vendorMode && <>
          <Chip label="Pendentes" selected={statusFilter === 'pending'} onPress={() => filterEntries('pending')} />
          <Chip label="Recusadas" selected={statusFilter === 'rejected'} onPress={() => filterEntries('rejected')} />
        </>}
        <Chip label="Ativas" selected={statusFilter === 'open'} onPress={() => filterEntries('open')} />

        <Chip label="Canceladas" selected={statusFilter === 'canceled'} onPress={() => filterEntries('canceled')} />

        <Chip label="Todas" selected={!statusFilter} onPress={() => filterEntries()} />

      </View>}

      {filteredEntries.length === 0 && <Text style={ui.body}>Nenhuma inscrição para este filtro.</Text>}

      {[...groups].map(([key, items]) => <ParticipationCard key={key} items={items} saved={refresh} openVendor={openVendor}
        focusDay={fromAgenda ? listingDay : undefined}
        allowApproval={!listingId || (openings[0].state === 'open' && !openings[0].ended && !openings[0].removed)} />)}

    </>}

    {result.value && (section !== 'openings' || showOpeningResults) && <>

      <View style={circuit.row}>

        {page > 0 && <Button variant="secondary" onPress={() => setPage(value => value - 1)}>Página anterior</Button>}

        {(!listingId && section === 'openings' ? openings.length : groups.size) === 60 &&

          <Button variant="secondary" onPress={() => setPage(value => value + 1)}>Próxima página</Button>}

      </View>

    </>}

  </>);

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

      <Text style={ui.body}>Remover esta vaga também cancela as inscrições e os convites pendentes.</Text>

      <Button variant="danger" busy={busy} onPress={() => void update('remove')}>Confirmar remoção da vaga</Button>

      <Button variant="secondary" disabled={busy} onPress={() => setConfirmRemove(false)}>Voltar</Button>

    </> : <View style={circuit.row}>

      {!opening.canceled && <Button variant="secondary" disabled={busy}

        onPress={() => void update(opening.state === 'open' ? 'close' : 'open')}>

        {opening.state === 'open' ? 'Fechar vaga' : 'Reabrir vaga'}

      </Button>}

      <Button variant="danger" disabled={busy} onPress={() => setConfirmRemove(true)}>Remover vaga</Button>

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

  }]}>{count === 1 ? '1 aprovação pendente' : count + ' aprovações pendentes'}</Text> : null;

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

    <Pressable accessibilityRole="button" accessibilityLabel={`Ver expositor ${item.vendor_profile.name}`} onPress={() => openVendor(item.vendor_id)}>
      <ProfileSummary item={item.vendor_profile} />
    </Pressable>

    {item.opening_title && item.opening_title !== item.market && <Text style={ui.label}>{item.opening_title}</Text>}

    {!marketContext && <Text style={ui.body}>{item.market}</Text>}

    {(item.recurring || items.length > 1 || item.scope_days.length > 1) &&

      <Text style={ui.label}>{item.recurring ? 'Participação recorrente' : 'Participação em várias datas'}</Text>}

    {(showPendingDates ? pending : pending.slice(0, 1)).map(date => <View key={date.id} style={participationStyles.entrySection}>

      <StatusTag>{date.date_change === 'added' ? 'Convite para nova data' :

        date.date_change === 'updated' ? 'Data alterada · nova confirmação' : statuses[date.status]}</StatusTag>

      <Text style={ui.body}>{dateAndTime(date.day, date.starts, date.ends)}</Text>

      {date.scope_days.length > 1 && <>

        <Text style={ui.label}>{date.scope_days.length} datas incluídas nesta confirmação</Text>

        <DatesSummary dates={date.scope_days} />

      </>}

      {!!date.note && <Text style={ui.body}>{date.note}</Text>}

      <EntryActions item={date} saved={saved} allowApproval={allowApproval} />

    </View>)}
    {pending.length > 1 && <Button variant="secondary" onPress={() => setShowPendingDates(value => !value)}>
      {showPendingDates ? 'Mostrar menos datas pendentes' : `Ver mais ${pending.length - 1} datas pendentes`}
    </Button>}

    {!!item.contact_phone && <>
      <Button variant="secondary" icon="chat-outline" onPress={() => setShowContact(value => !value)}>{showContact ? 'Ocultar contato' : 'Contato do participante'}</Button>
      {showContact && <Button variant="secondary" social="whatsapp" onPress={() => openUrl('https://wa.me/' + item.contact_phone)}>Falar no WhatsApp</Button>}
    </>}

    {confirmed.length > 0 && <StatusTag>{confirmed.length === 1 ? 'Confirmada' : confirmed.length + ' datas confirmadas'}</StatusTag>}

    {confirmed.length > 1 && manageDates && <>

      <Button variant="danger" onPress={() => setCancelAll(true)}>Cancelar todas as participações</Button>

      {cancelAll && <>

        <Text style={ui.body}>Cancelar todas as próximas datas deste negócio nesta vaga?</Text>

        <ErrorText>{cancelError}</ErrorText>

        <Button variant="danger" busy={cancelBusy} onPress={() => void cancelSeries()}>Confirmar cancelamento de todas</Button>

        <Button variant="secondary" onPress={() => setCancelAll(false)}>Voltar</Button>

      </>}

    </>}

    {confirmed.length > 1 && <DatesSummary dates={confirmed.map(date => date.day)} />}

    {confirmed.length > 1 && <Button variant="secondary" onPress={() => setManageDates(value => !value)}>

      {manageDates ? 'Ocultar detalhes das datas' : 'Gerenciar datas'}

    </Button>}

    {visibleConfirmed.map(date => <View key={date.id} style={participationStyles.entrySection}>

      <Text style={ui.label}>{displayDate(date.day)}</Text>

      {!!date.decision_note && <Text style={ui.body}>{date.decision_note}</Text>}

      <EntryActions item={date} saved={saved} allowApproval={allowApproval} />

    </View>)}

    {history.length > 0 && !singleHistory && <Button variant="secondary" onPress={() => setShowHistory(value => !value)}>

      {showHistory ? 'Ocultar histórico' : 'Ver histórico (' + history.length + ')'}

    </Button>}

    {(singleHistory || showHistory) && history.map(date => <View key={date.id} style={circuit.row}>

      <Text style={ui.small}>{displayDate(date.day)}</Text>

      <StatusTag warning={date.status === 'canceled' || date.status === 'withdrawn' || date.canceled}>{statuses[date.status]}</StatusTag>

      {!!date.decision_note && <Text style={ui.small}>{date.decision_note}</Text>}

    </View>)}

    {openListing && <Button variant="secondary" onPress={openListing}>Ver vaga</Button>}

  </Panel>;

}

function DatesSummary({ dates }: { dates: string[] }) {

  const [expanded, setExpanded] = useState(false);

  return <>

    <Text style={ui.body}>{(expanded ? dates : dates.slice(0, 4)).map(displayDate).join(' · ')}</Text>

    {dates.length > 4 && <Button variant="secondary" onPress={() => setExpanded(value => !value)}>

      {expanded ? 'Ver menos datas' : 'Ver todas as datas'}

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

      {item.applicant ? 'Aceite o convite para confirmar esta data no seu calendário.' : 'Aguardando a confirmação do expositor.'}

    </Text>}

    {!decision && (review || withdraw) && <View style={circuit.row}>

      {review && <>

        {allowApproval && <Button onPress={() => setDecision('confirm')}>{item.status === 'invited' ? 'Aceitar convite' : 'Aprovar inscrição'}</Button>}

        <Button variant="secondary" onPress={() => setDecision('decline')}>Recusar</Button>

      </>}

      {withdraw && <Button variant="danger" onPress={() => setDecision('withdraw')}>

        {item.status === 'confirmed' ? (item.applicant ? 'Cancelar minha participação' : 'Cancelar participação') :

          item.applicant ? 'Retirar minha inscrição' : 'Retirar convite'}

      </Button>}

    </View>}

    {decision && <Sheet title={decision === 'confirm' ? 'Confirmar participação' : decision === 'decline' ? 'Recusar inscrição' : 'Cancelar participação'} onClose={() => { if (!busy) setDecision(undefined); }}>

      {decision === 'confirm' && item.scope_days.length > 1 &&

        <Text style={ui.body}>A confirmação inclui {item.scope_days.length} datas desta feira.</Text>}

      {decision === 'withdraw' && item.applicant && <Text style={ui.body}>{item.status === 'confirmed'

        ? 'Seu negócio sairá da lista pública de expositores desta data.'

        : 'Sua inscrição será retirada desta vaga.'}</Text>}

      <Field icon="note-text-outline" label="Observação da decisão (opcional)" value={note} maxLength={600} onChangeText={setNote} />

      <FormActions busy={busy} error={error} label={

        decision === 'confirm' ? 'Confirmar participação' : decision === 'decline' ? 'Confirmar recusa' :

          item.status === 'confirmed' ? 'Confirmar cancelamento' : 'Confirmar retirada'

      } onSave={() => void submit()} onCancel={() => setDecision(undefined)} />

    </Sheet>}

  </>;

}

function BatchForm({ selected, cancel, done, renderPage }: {

  selected: { opening: Opening }; cancel: () => void; done: () => void;
  renderPage: RenderPage;

}) {

  const { opening } = selected;

  const [chosenVendor, setChosenVendor] = useState('');

  const [chosen, setChosen] = useState([opening.id]);

  const [note, setNote] = useState('');

  const [busy, setBusy] = useState(false);

  const [error, setError] = useState('');

  const loadVendors = useCallback(async () => (await api.mine()).vendors.filter(item => opening.eligible_vendor_ids.includes(item.id)),
    [opening.eligible_vendor_ids]);

  const vendors = useResource(loadVendors);

  const matches = vendors.value ?? [];

  const vendor = matches.some(item => item.id === chosenVendor) ? chosenVendor :

    matches.length === 1 ? matches[0].id : '';

  const loadDates = useCallback(() => api.dashboard(0, opening.market_id), [opening.market_id]);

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

    <Text style={ui.label}>Feira</Text>

    <Text style={ui.sectionTitle}>{opening.market}</Text>

    {opening.title && opening.title !== opening.market && <Text style={ui.label}>{opening.title}</Text>}

    <CategoryTags values={[opening.category]} />

    <NetworkState {...vendors} retry={vendors.reload} />

    {vendors.value?.map(item => <Chip key={item.id} label={item.name + ' · ' + cityLabel(item.city)}

      selected={vendor === item.id} onPress={() => setChosenVendor(item.id)} />)}

    {vendors.value?.length === 0 && <Text style={ui.body}>Nenhum expositor disponível nesta categoria e data.</Text>}

    {opening.recurring && <Text style={ui.label}>Esta vaga inclui todas as datas já cadastradas a partir de {displayDate(opening.day)}.</Text>}

    <SectionHeading>Selecione as vagas</SectionHeading>

    <NetworkState {...dates} retry={dates.reload} />

    <View style={circuit.row}>{(related.some(item => item.id === opening.id) ? related : [opening, ...related]).map(item =>

      <Chip key={item.id} label={(item.title ? item.title + ' · ' : '') + (item.selected_days.length > 1 ? item.selected_days.map(displayDate).join(' · ')

        : dateAndTime(item.day, item.starts, item.ends)) + ' · ' + feeLabel(item.fee_cents, item.fee_frequency) + (item.recurring ? ' · Recorrente' : '')}

        selected={chosen.includes(item.id)} onPress={() => setChosen(value =>

          value.includes(item.id) ? value.filter(id => id !== item.id) : value.length < 30 ? [...value, item.id] : value)} />)}

    </View>

    <Field icon="note-text-outline" label="Observação (opcional)" value={note} onChangeText={setNote} maxLength={600} multiline />

    <ErrorText>{error}</ErrorText>

    <Button busy={busy} disabled={!vendor || !chosen.length} onPress={() => void submit()}>Enviar inscrição</Button>

  </>, { title: 'Inscrever negócio', back: <IconButton name="arrow-left" label="Voltar" onPress={cancel} disabled={busy} /> });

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

  const load = useCallback(() => api.market(marketId), [marketId]);

  const market = useResource(load);

  const available = (market.value?.dates ?? []).filter(item => !item.canceled && (!existing || item.day >= date.day));

  const dates = available.filter(item => selected.includes(item.id));

  async function save() {

    if (title.trim().length < 2) return setError(errorMessage({ message: 'invalid_opening_title' }));

    const parsed = fee.trim() ? parsePrice(fee) : null;

    if (fee.trim() && parsed == null) return setError('Informe uma taxa válida em reais.');

    setBusy(true); setError('');

    try {

      if (!recurring && !dates.length) { setError('Selecione pelo menos uma data da feira.'); return; }

      await api.saveOpening(recurring ? date.id : dates[0].id, existing?.id ?? null, title.trim(), category,

        parsed, note, existing?.closed ?? false, recurring, recurring ? null : dates.map(item => item.id), frequency);

      done();

    }

    catch (failure) { setError(errorMessage(failure)); }

    finally { setBusy(false); }

  }

  return <>


    <Text style={ui.sectionTitle}>{marketName}</Text>

    {market.value && <Text style={ui.body}>{cityLabel(market.value.city)}</Text>}

    <Field icon="format-title" label="Título da vaga" value={title} onChangeText={setTitle} maxLength={100}

      placeholder="Ex.: Barraca de comidas para a feira de sábado" />

    <CategoryField optional allLabel="Qualquer categoria" value={category === 'any' ? undefined : category}

      onChange={value => setCategory(value ?? 'any')} />

    <SectionHeading>Datas</SectionHeading>
    <View style={circuit.row}>

      <Chip label="Recorrente" selected={recurring} onPress={() => setRecurring(true)} />

      <Chip label="Datas específicas" selected={!recurring} onPress={() => setRecurring(false)} />

    </View>

    {recurring ? <Text style={ui.body}>O expositor se compromete com todas as datas já cadastradas a partir de {displayDate(date.day)}.</Text> :

      <>

        <NetworkState {...market} retry={market.reload} />

        <View style={circuit.row}>{available.map(item => <Chip key={item.id}

          label={dateAndTime(item.day, item.starts, item.ends)} selected={selected.includes(item.id)}

          onPress={() => {

            if (existing && item.id === date.id) return;

            setSelected(value => value.includes(item.id) ? value.filter(id => id !== item.id) : [...value, item.id]);

          }} />)}</View>

      </>}

    <SectionHeading>Taxa de participação</SectionHeading>
    <Text style={ui.label}>Frequência da taxa</Text>

    <View style={circuit.row}>{[{id:'occurrence',name:'Por ocorrência'},{id:'monthly',name:'Mensal'},{id:'na',name:'Não se aplica'}].map(option =>

      <Chip key={option.id} label={option.name} selected={frequency===option.id} onPress={() => setFrequency(option.id)} />)}</View>

    <Field icon="cash" label="Taxa de participação (R$, opcional)" value={fee} onChangeText={setFee} inputMode="decimal" />

    <SectionHeading>Informações adicionais</SectionHeading>
    <Field icon="note-text-outline" label="Observação (opcional)" value={note} onChangeText={setNote} maxLength={600} multiline />

    <FormActions busy={busy} error={error} onSave={() => void save()} onCancel={cancel} />

  </>;

}

const participationStyles = StyleSheet.create({
  detailSummary: { gap: 6, paddingVertical: 8 },
  entrySection: { gap: 10, paddingTop: 14, borderTopWidth: 1, borderTopColor: color.border },
  openingImage: { width: '100%', height: 176, borderRadius: 18, backgroundColor: color.light },
  openingPlaceholder: { width: '100%', height: 132, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: '#DCE9FF' },
  openingIcon: { width: 68, height: 68, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.82)', alignItems: 'center', justifyContent: 'center' },
});

