import { useCallback, useRef, useState } from 'react';
import { Keyboard, Linking, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { getRandomBytesAsync, randomUUID } from 'expo-crypto';
import createQr from 'qrcode-generator';
import { api, categories, errorMessage, type BulkOpeningSpot, type Category, type Market, type MarketDate, type OpeningCategory,
  type PrivateInvite, type RosterTerms, type Schedule } from './circuito-api';
import { locale, t } from './circuito-language';
import { CardList, categoryIcons, categoryKeys, CategoryTags, dateAndTime, feeLabel, NetworkState, Panel, ParticipationFeeField, styles as circuit, SubcategoryTags, useResource, type RenderPage } from './circuito-ui';
import { cityCountry, cityLabel, formatPriceInput, parsePrice, type City, type Country } from './model';
import { inviteUrl, type InviteReference } from './roster-invite-links';
import { Button, Chip, color, Empty, ErrorText, Field, Icon, IconButton, PickerField, SectionHeading, Sheet, styles as ui } from './ui';
import { vendorSubcategoryOptions } from './vendor-subcategory-options';

type FeeDraft = { fee: string; frequency: RosterTerms['frequency'] };
type TermsDraft = FeeDraft & { dates: string[]; recurring: boolean; note: string };
type ToolProps = { market: Market; date: MarketDate; dates: MarketDate[]; cancel: () => void; done: () => void; scrollToTop: () => void };
const frequencies = { na: 'Não se aplica', occurrence: 'Por ocorrência', monthly: 'Mensal' } as const;
const frequencyOptions = Object.keys(frequencies) as FeeDraft['frequency'][];
const batchFeeOptions = ['na', 'occurrence'] as const;
const hasRecurringSchedule = (schedule: Market['schedule']) => !!schedule && schedule.frequency !== 'once' && schedule.frequency !== 'custom';
const initialTerms = (id: string, schedule: Market['schedule']): TermsDraft => ({
  dates: [id], recurring: hasRecurringSchedule(schedule), fee: '', frequency: 'occurrence', note: '',
});
const inviteStatuses: Record<PrivateInvite['status'], string> = {
  pending: 'Pendente', accepted: 'Aceito', declined: 'Recusado', revoked: 'Revogado', expired: 'Expirado',
};
const inviteRequestStatuses = {
  applied: 'Aguardando aprovação', confirmed: 'Participação confirmada.', invited: 'Aguardando reconfirmação',
  declined: 'Solicitação recusada', withdrawn: 'Solicitação retirada', canceled: 'Participação cancelada',
} as const;

function termsForSubmit(draft: TermsDraft, dates: MarketDate[], market: Market): RosterTerms | undefined {
  const fee = draft.fee.trim() ? parsePrice(draft.fee, cityCountry(market.city)) : null;
  const selected = dates.filter(date => draft.dates.includes(date.id) && !date.canceled && !date.ended)
    .sort((first, second) => first.day.localeCompare(second.day));
  if (selected.length !== draft.dates.length || !selected.length || (draft.fee.trim() && fee == null)) return undefined;
  return { ...draft, dates: selected.map(date => date.id), fee };
}

function cadenceLabel(schedule: Schedule) {
  const hours = schedule.starts.slice(0, 5) + '–' + schedule.ends.slice(0, 5);
  if (schedule.frequency === 'monthly') return t('Mensal · dias {0} · {1}', schedule.month_days?.join(', ') ?? '', hours);
  const weekday = new Intl.DateTimeFormat(locale(), { weekday: 'short', timeZone: 'UTC' });
  const names = schedule.weekdays.map(day => weekday.format(new Date(Date.UTC(2026, 0, 4 + day))));
  return t('Semanal · {0} · {1}', names.join(', '), hours);
}

function FeeFrequency({ value, onChange, options = frequencyOptions }: {
  value: FeeDraft['frequency']; onChange: (frequency: FeeDraft['frequency']) => void; options?: readonly FeeDraft['frequency'][];
}) {
  return <View style={circuit.row}>{options.map(frequency =>
    <Chip key={frequency} label={t(frequencies[frequency])} selected={value === frequency}
      onPress={() => onChange(frequency)} />)}</View>;
}

function SpotFeeFields({ country, value, onChange }: { country: Country; value: FeeDraft; onChange: (value: Partial<FeeDraft>) => void }) {
  return <View style={styles.feeRow}>
    <View style={styles.feeColumn}>
      <ParticipationFeeField compact country={country} value={value.fee} onChangeText={fee => onChange({ fee })} />
    </View>
    <View accessibilityRole="radiogroup" accessibilityLabel={t('Frequência da taxa')} style={styles.frequencySegments}>
      {batchFeeOptions.map((frequency, index) => {
        const selected = value.frequency === frequency;
        return <Pressable key={frequency} accessibilityRole="radio"
          accessibilityState={{ checked: selected }} aria-checked={selected}
          style={({ pressed }) => [styles.frequencySegment, index > 0 && styles.frequencyDivider,
            selected && styles.frequencySelected, pressed && ui.pressed]}
          onPress={() => onChange({ frequency })}>
          <Text style={[ui.chipText, styles.frequencyLabel, selected && ui.selectedChipText]}>
            {t(frequencies[frequency])}
          </Text>
        </Pressable>;
      })}
    </View>
  </View>;
}

function AdditionalInformation({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  return <View style={ui.field}>
    <Pressable accessibilityRole="button" accessibilityLabel={t('Informações adicionais')}
      accessibilityState={{ expanded }} aria-expanded={expanded} onPress={() => setExpanded(current => !current)}
      style={({ pressed }) => [styles.additionalInformation, pressed && ui.pressed]}>
      <Icon name="text-box-outline" size={20} />
      <View style={styles.additionalInformationLabel}>
        <Text style={ui.label}>{t('Informações adicionais')}</Text>
        <Text style={styles.additionalInformationHint}>{t(expanded ? 'Toque para recolher' :
          value.trim() ? 'Toque para editar os detalhes' : 'Toque para adicionar detalhes (opcional)')}</Text>
      </View>
      <View style={styles.additionalInformationToggle}>
        <Icon name={expanded ? 'minus' : value.trim() ? 'pencil-outline' : 'plus'} size={22} />
      </View>
    </Pressable>
    {expanded && <Field label={t('Informações adicionais')} multiline maxLength={600} value={value}
      onChangeText={onChange} />}
  </View>;
}

function TermsFields({ market, dates, draft, change, showNote = true, showFee = true, feeOptions, compact = false }: {
  market: Market; dates: MarketDate[]; draft: TermsDraft; change: (value: TermsDraft) => void;
  showNote?: boolean; showFee?: boolean; feeOptions?: readonly FeeDraft['frequency'][]; compact?: boolean;
}) {
  const [picking, setPicking] = useState(false);
  const available = dates.filter(item => !item.canceled && !item.ended);
  const recurring = hasRecurringSchedule(market.schedule);
  const selected = available.filter(item => draft.dates.includes(item.id));
  return <>
    {compact ? <Text style={ui.label}>{t('Datas e horário')}</Text> : <SectionHeading>{t('Datas e horário')}</SectionHeading>}
    <View style={circuit.row}>
      <Chip label={t('Datas selecionadas')} selected={!draft.recurring} onPress={() => change({ ...draft, recurring: false })} />
      {recurring && <Chip label={t('Recorrente')} selected={draft.recurring}
        onPress={() => change({ ...draft, recurring: true, dates: draft.dates.slice(0, 1) })} />}
    </View>
    {draft.recurring && market.schedule && <Text style={compact ? ui.small : ui.body}>{cadenceLabel(market.schedule)}</Text>}
    <PickerField icon="calendar-blank-outline" value={selected.length === 1 ? dateAndTime(selected[0].day, selected[0].starts, selected[0].ends) :
      selected.length ? t('{0} datas selecionadas', selected.length) : t('Selecione pelo menos uma data da feira.')}
      expanded={picking} onPress={() => setPicking(true)} />
    {picking && <Sheet title={t(draft.recurring ? 'Data inicial' : 'Datas selecionadas')} onClose={() => setPicking(false)}>
      {available.map(item => {
        const checked = draft.dates.includes(item.id);
        return <Button key={item.id} variant={checked ? 'primary' : 'secondary'} icon={checked ? 'check' : 'calendar-blank-outline'} onPress={() => {
          change({ ...draft, dates: draft.recurring ? [item.id] : checked ? draft.dates.filter(id => id !== item.id) : [...draft.dates, item.id] });
          if (draft.recurring) setPicking(false);
        }}>{dateAndTime(item.day, item.starts, item.ends)}</Button>;
      })}
      <Button variant="secondary" onPress={() => setPicking(false)}>{t('Concluir')}</Button>
    </Sheet>}
    {showFee && (compact ? <View style={styles.compactFee}>
      <Text style={ui.label}>{t('Taxa de participação')}</Text>
      <SpotFeeFields country={cityCountry(market.city)} value={draft} onChange={value => change({ ...draft, ...value })} />
    </View> : <>
      <SectionHeading>{t('Taxa de participação')}</SectionHeading>
      <FeeFrequency options={feeOptions} value={draft.frequency} onChange={frequency => change({ ...draft, frequency })} />
      <ParticipationFeeField country={cityCountry(market.city)} value={draft.fee} onChangeText={fee => change({ ...draft, fee })} />
    </>)}
    {showNote && <Field icon="text-box-outline" label={t('Observação (opcional)')} maxLength={600} multiline value={draft.note}
      onChangeText={note => change({ ...draft, note })} />}
  </>;
}

function TermsSummary({ dates, schedule, fee, frequency, city, note, showFee = true }: {
  dates: PrivateInvite['dates']; schedule?: Schedule | null; fee: number | null; frequency: string; city: City; note?: string | null; showFee?: boolean;
}) {
  return <>
    {schedule && <Text style={ui.label}>{cadenceLabel(schedule)}</Text>}
    {dates.map(date => <Text key={date.id} style={ui.body}>{dateAndTime(date.day, date.starts, date.ends)}</Text>)}
    {showFee && <Text style={ui.body}>{feeLabel(fee, frequency, city)}</Text>}
    {!!note?.trim() && <Text style={ui.body}>{note}</Text>}
  </>;
}

type SpotDraft = Omit<BulkOpeningSpot, 'category' | 'title' | 'spots'> & { category?: Category; quantity: string };
type ConfiguredSpot = SpotDraft & { category: Category };
type SpotTerms = Pick<BulkOpeningSpot, 'schedule' | 'pricing'>;
type SpotEditor = { index: number; spot: SpotDraft; fee?: FeeDraft };
type TermsTarget = 'batch' | 'current' | number;
const maxBatchSpots = 30;
const maxOpeningSpots = 200;
const maxOpeningTitleLength = 100;
const emptySpot = (): SpotDraft => ({ subcategories: [], quantity: '1' });
const spotQuantity = (value: string) => Number(value || '1');
const validQuantity = (value: string) => {
  const quantity = spotQuantity(value);
  return Number.isInteger(quantity) && quantity >= 1 && quantity <= maxOpeningSpots;
};

function completeSpot(spot: SpotDraft): spot is ConfiguredSpot {
  return !!spot.category && spot.subcategories.length === 1 && validQuantity(spot.quantity);
}

function listingTitle(category: Category, tags: string[]) {
  const label = t(categories[category]);
  const names = tags.map(tag => t(tag));
  for (let shown = names.length; shown > 0; shown--) {
    const remaining = names.length - shown;
    const subcategories = names.slice(0, shown).join(', ') + (remaining ? ` +${remaining}` : '');
    const title = t('Vaga para {0} – {1}', label, subcategories);
    if (title.length <= maxOpeningTitleLength) return title;
  }
  return t('Vaga para {0}', label);
}

export function BulkOpeningWizard({ market, date, dates, cancel, done, scrollToTop, renderPage, initialCategory }: ToolProps & {
  renderPage: RenderPage; initialCategory?: OpeningCategory;
}) {
  const [draft, setDraft] = useState(() => initialTerms(date.id, market.schedule));
  const [spots, setSpots] = useState<ConfiguredSpot[]>([]);
  const [editor, setEditor] = useState<SpotEditor | null>(() => ({ index: 0, spot: emptySpot() }));
  const [tagsEditor, setTagsEditor] = useState<{ category: Category; tag?: string } | undefined>(() =>
    initialCategory && initialCategory !== 'any' ? { category: initialCategory } : undefined);
  const [pickingCategory, setPickingCategory] = useState(initialCategory !== undefined);
  const [initialSelection, setInitialSelection] = useState(initialCategory !== undefined);
  const [choosingNewSpot, setChoosingNewSpot] = useState(false);
  const [editorHistory, setEditorHistory] = useState<(SpotEditor | null)[]>([]);
  const [termsEditor, setTermsEditor] = useState<{ target: TermsTarget; draft: TermsDraft }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<{ id: string; body: string }>(undefined);
  const country = cityCountry(market.city);
  const terms = termsForSubmit(draft, dates, market);
  const editingSavedSpot = editor != null && editor.index < spots.length;
  const spotFee = editor?.fee ?? feeDraftFor(editor?.spot);
  const spotCategory = editor?.spot.category;
  const quantity = spotQuantity(editor?.spot.quantity ?? '');

  function feeDraftFor(spot?: SpotTerms): FeeDraft {
    return spot?.pricing
      ? { fee: formatPriceInput(spot.pricing.fee, country), frequency: spot.pricing.frequency }
      : { fee: draft.fee, frequency: draft.frequency };
  }

  function pricingOverride(fee: number | null, frequency: FeeDraft['frequency']): SpotTerms['pricing'] {
    return fee !== terms?.fee || frequency !== terms?.frequency ? { fee, frequency } : undefined;
  }

  function showSpot(next: SpotEditor | null, remember = true) {
    if (remember) setEditorHistory(history => [...history, editor]);
    setError('');
    Keyboard.dismiss();
    closeCategories();
    setEditor(next);
    scrollToTop();
  }

  function updateCurrentSpot(change: Partial<SpotDraft>) {
    setEditor(current => current && { ...current, spot: { ...current.spot, ...change } });
  }

  function updateCurrentFee(change: Partial<FeeDraft>) {
    setEditor(current => {
      if (!current || current.index !== editor?.index) return current;
      const fee = current.fee ?? feeDraftFor(current.spot);
      const next = { ...fee, ...change };
      return next.fee === fee.fee && next.frequency === fee.frequency ? current : { ...current, fee: next };
    });
  }

  function openTags(category?: Category) {
    if (!category || !editor) return;
    Keyboard.dismiss();
    setChoosingNewSpot(false);
    setPickingCategory(true);
    setTagsEditor({ category, tag: category === editor.spot.category ? editor.spot.subcategories[0] : undefined });
  }

  function closeCategories() {
    setPickingCategory(false);
    setTagsEditor(undefined);
    setChoosingNewSpot(false);
  }

  function dismissCategories() {
    if (initialSelection) { cancel(); return; }
    if (choosingNewSpot) { goBack(); return; }
    closeCategories();
  }

  function backFromSubcategory() {
    if (initialSelection && initialCategory === 'any') setTagsEditor(undefined);
    else if (initialCategory !== undefined || choosingNewSpot) dismissCategories();
    else setTagsEditor(undefined);
  }

  function saveTags(selection: NonNullable<typeof tagsEditor>) {
    if (!editor || !selection.tag) return;
    updateCurrentSpot({ category: selection.category, subcategories: [selection.tag] });
    setInitialSelection(false);
    closeCategories();
  }

  function saveSpot(createMore = false) {
    if (!editor || !completeSpot(editor.spot) || (createMore && spots.length >= maxBatchSpots - 1)) return;
    const updated = [...spots];
    const pricing = editor.fee ? pricingOverride(parsePrice(editor.fee.fee, country), editor.fee.frequency) : editor.spot.pricing;
    updated[editor.index] = { ...editor.spot, quantity: String(spotQuantity(editor.spot.quantity)), pricing };
    setSpots(updated);
    if (createMore) addSpot(updated.length, updated[editor.index]);
    else showSpot(null);
  }

  function addSpot(index: number, previous?: ConfiguredSpot) {
    const category = initialCategory !== undefined ? previous?.category : undefined;
    const schedule = previous?.schedule ?? draft;
    showSpot({ index, spot: { ...emptySpot(), category, note: previous?.note ?? draft.note,
      schedule: { dates: [...schedule.dates], recurring: schedule.recurring } }, fee: feeDraftFor(previous) });
    if (category) {
      setChoosingNewSpot(true);
      setTagsEditor({ category });
      setPickingCategory(true);
    }
  }

  function removeSpot(index: number) {
    setEditorHistory([]);
    setSpots(current => current.filter((_, at) => at !== index));
    if (spots.length === 1) showSpot({ index: 0, spot: emptySpot() }, false);
  }

  function goBack() {
    if (!editorHistory.length) { cancel(); return; }
    setEditorHistory(history => history.slice(0, -1));
    showSpot(editorHistory.at(-1) ?? null, false);
  }

  function openTermsEditor(target: TermsTarget) {
    const item = target === 'batch' ? undefined : target === 'current' ? editor?.spot : spots[target];
    setTermsEditor({
      target,
      draft: {
        ...draft,
        ...item?.schedule,
        ...feeDraftFor(item),
      },
    });
    setError('');
    scrollToTop();
  }

  function closeTermsEditor() {
    Keyboard.dismiss();
    setTermsEditor(undefined);
    scrollToTop();
  }

  function saveTerms(edited: RosterTerms) {
    if (!termsEditor) return;
    const { target } = termsEditor;
    if (target === 'batch') {
      setDraft(termsEditor.draft);
    } else {
      const changedSchedule = edited.recurring !== terms?.recurring || edited.dates.join(',') !== terms?.dates.join(',');
      const schedule = changedSchedule ? { dates: edited.dates, recurring: edited.recurring } : undefined;
      if (target === 'current') updateCurrentSpot({ schedule });
      else setSpots(current => current.map((spot, index) => index === target
        ? { ...spot, schedule, pricing: pricingOverride(edited.fee, edited.frequency) } : spot));
    }
    closeTermsEditor();
  }

  function spotTermsSummary(item: SpotTerms, showFee = true) {
    if (!terms) return null;
    const schedule = item.schedule ?? terms;
    const pricing = item.pricing ?? terms;
    return <TermsSummary dates={dates.filter(date => schedule.dates.includes(date.id))}
      schedule={schedule.recurring ? market.schedule : undefined} fee={pricing.fee} frequency={pricing.frequency} city={market.city} showFee={showFee} />;
  }

  async function publish() {
    if (busy || !terms || !spots.length) return;
    const openings = spots.map(({ quantity, ...spot }): BulkOpeningSpot => ({
      ...spot, title: listingTitle(spot.category, spot.subcategories), spots: spotQuantity(quantity),
    }));
    const body = JSON.stringify([terms, openings]);
    if (request.current?.body !== body) request.current = { id: randomUUID(), body };
    setBusy(true);
    setError('');
    try { await api.publishOpeningSpots(market.id, request.current.id, terms, openings); done(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  if (termsEditor) {
    const edited = termsForSubmit(termsEditor.draft, dates, market);
    const { target } = termsEditor;
    const batch = target === 'batch';
    const datesOnly = target === 'current';
    const title = t(batch ? 'Editar configurações do lote' : datesOnly ? 'Editar datas' : 'Editar datas e taxa');
    const item = target === 'current' ? editor?.spot : typeof target === 'number' ? spots[target] : undefined;
    return renderPage(<>
      <Text style={ui.label}>{item?.category ? listingTitle(item.category, item.subcategories) : market.name}</Text>
      <TermsFields market={market} dates={dates} draft={termsEditor.draft}
        change={next => setTermsEditor({ ...termsEditor, draft: next })} showNote={batch} showFee={!datesOnly} feeOptions={batchFeeOptions} />
      <Button disabled={!edited} onPress={() => { if (edited) saveTerms(edited); }}>
        {t(batch ? 'Salvar configurações do lote' : datesOnly ? 'Salvar datas' : 'Salvar datas e taxa')}
      </Button>
      <Button variant="secondary" onPress={closeTermsEditor}>{t('Cancelar')}</Button>
    </>, { title, back: { onPress: closeTermsEditor } });
  }

  return renderPage(<>
    <Text style={ui.label}>{market.name}</Text>
    {editor ? <>
      {!(initialCategory !== undefined && (initialSelection || spotCategory)) && <>
        <SectionHeading>{t('Categorias')}</SectionHeading>
        <PickerField icon="shape-outline" value={t(spotCategory ? 'Editar categorias' : 'Selecionar categorias')}
          expanded={pickingCategory} onPress={() => { Keyboard.dismiss(); setTagsEditor(undefined); setPickingCategory(true); }} />
      </>}
      {pickingCategory && <Sheet title={tagsEditor ? t(categories[tagsEditor.category]) : t('Categorias')}
        contentKey={tagsEditor?.category ?? 'categories'} onClose={dismissCategories}
        onBack={tagsEditor ? backFromSubcategory : undefined}
        footer={tagsEditor && <Button disabled={!tagsEditor.tag} onPress={() => saveTags(tagsEditor)}>{t('Concluir')}</Button>}>
        {tagsEditor ? <>
        <Text style={ui.body}>{t('Selecione uma subcategoria para esta vaga.')}</Text>
        {vendorSubcategoryOptions[tagsEditor.category].map(group => <View key={group.title} style={ui.field}>
          <SectionHeading>{t(group.title)}</SectionHeading>
          <View style={circuit.row}>{group.labels.map(label => {
            const selected = tagsEditor.tag === label;
            return <Chip key={label} label={t(label)} selected={selected} icon={selected ? 'check' : undefined}
              onPress={() => setTagsEditor({ ...tagsEditor, tag: label })} />;
          })}</View>
        </View>)}
        </> : <>
          <Text style={ui.body}>{t('Toque em uma categoria para escolher a subcategoria da vaga.')}</Text>
          <View style={styles.categoryOptions}>{categoryKeys.map(category => {
            const selected = spotCategory === category;
            return <Pressable key={category} accessibilityRole="button" accessibilityLabel={t(categories[category])}
              accessibilityState={{ selected }} aria-pressed={selected} onPress={() => openTags(category)}
              style={({ pressed }) => [styles.categoryOption, selected && styles.categoryOptionSelected, pressed && ui.pressed]}>
              <Icon name={categoryIcons[category]} />
              <View style={styles.categoryOptionLabel}>
                <Text style={ui.label}>{t(categories[category])}</Text>
                {selected && <Text style={ui.small}>{t(editor.spot.subcategories.length ? '1 subcategoria' : 'Categoria adicionada')}</Text>}
              </View>
              {selected && <Icon name="check" size={20} />}
              <Icon name="chevron-right" size={20} tint={color.muted} />
            </Pressable>;
          })}</View>
        </>}
      </Sheet>}
      {spotCategory && <View style={styles.selectedCategories}>
        <Text style={ui.label}>{t('Categorias selecionadas')}</Text>
        <View style={circuit.row}>
        <Chip selected label={t(categories[spotCategory])} icon={categoryIcons[spotCategory]} onPress={() => openTags(spotCategory)}
          onRemove={() => updateCurrentSpot({ category: undefined, subcategories: [] })} />
        {editor.spot.subcategories.map(label => <Chip key={label} selected icon="check" label={t(label)}
          onPress={() => openTags(spotCategory)}
          onRemove={() => updateCurrentSpot({ subcategories: editor.spot.subcategories.filter(tag => tag !== label) })} />)}
        </View>
      </View>}
      <View style={styles.quantityRow}>
        <Text style={ui.label}>{t('Quantidade de vagas')}</Text>
        <View style={styles.quantityControl}>
          <IconButton name="minus" label={t('Diminuir quantidade de vagas')} disabled={quantity <= 1}
            onPress={() => updateCurrentSpot({ quantity: String(Math.min(maxOpeningSpots, quantity - 1)) })} />
          <Field label={t('Quantidade de vagas')} value={editor.spot.quantity} inputPlaceholder="1" inputMode="numeric"
            maxLength={3} style={styles.quantityInput} onChangeText={value => {
              if (/^\d{0,3}$/.test(value)) updateCurrentSpot({ quantity: value });
            }} />
          <IconButton name="plus" label={t('Aumentar quantidade de vagas')} disabled={quantity >= maxOpeningSpots}
            onPress={() => updateCurrentSpot({ quantity: String(quantity + 1) })} />
        </View>
      </View>
      {!validQuantity(editor.spot.quantity) && <ErrorText>{t('Informe de 1 a {0} vagas.', maxOpeningSpots)}</ErrorText>}
      <SpotFeeFields key={editor.index} country={country} value={spotFee} onChange={updateCurrentFee} />
      <AdditionalInformation key={`note-${editor.index}`} value={editor.spot.note ?? draft.note}
        onChange={note => updateCurrentSpot({ note })} />
      <Panel>
        {spotTermsSummary(editor.spot, false)}
        <View style={circuit.row}><Chip label={t('Editar datas')} onPress={() => openTermsEditor('current')} /></View>
      </Panel>
      {!editingSavedSpot && spots.length < maxBatchSpots - 1 && <Button variant="secondary" icon="plus" disabled={!completeSpot(editor.spot)}
        onPress={() => saveSpot(true)}>{t('Criar mais')}</Button>}
      <Button disabled={!completeSpot(editor.spot) && (editingSavedSpot || !spots.length)} onPress={() => {
        if (completeSpot(editor.spot)) saveSpot();
        else if (!editingSavedSpot && spots.length) showSpot(null);
      }}>
        {t(editingSavedSpot ? 'Concluir edição' : 'Revisar anúncios')}
      </Button>
    </> : <>
      <SectionHeading>{t('Revisar anúncios')}</SectionHeading>
      <View style={circuit.row}>
        <Chip label={t('Editar configurações do lote')} disabled={busy} onPress={() => openTermsEditor('batch')} />
      </View>
      <CardList>{spots.map((item, index) => <Panel key={index}>
        {spots.length > 1 && <Text style={ui.small}>{t('Anúncio #{0}', index + 1)}</Text>}
        <Text style={ui.label}>{listingTitle(item.category, item.subcategories)}</Text>
        <CategoryTags values={[item.category]} />
        <SubcategoryTags values={item.subcategories} />
        <Text style={ui.body}>{item.quantity === '1' ? t('1 vaga por data') : t('{0} vagas por data', item.quantity)}</Text>
        {spotTermsSummary(item)}
        {!!(item.note ?? terms?.note)?.trim() && <Text style={ui.body}>{item.note ?? terms?.note}</Text>}
        <View style={circuit.row}>
          <Chip label={t('Editar anúncio')} disabled={busy} onPress={() => showSpot({ index, spot: item })} />
          <Chip label={t('Editar datas e taxa')} disabled={busy} onPress={() => openTermsEditor(index)} />
          <Chip label={t('Remover anúncio')} disabled={busy} onPress={() => removeSpot(index)} />
        </View>
      </Panel>)}</CardList>
      {spots.length < maxBatchSpots && <Button variant="secondary" icon="plus" disabled={busy}
        onPress={() => addSpot(spots.length, spots[spots.length - 1])}>{t('Criar mais')}</Button>}
      <Button busy={busy} disabled={!terms || !spots.length} onPress={() => void publish()}>
        {spots.length === 1 ? t('Publicar anúncio') : t('Publicar {0} anúncios', spots.length)}
      </Button>
      <Button variant="secondary" disabled={busy} onPress={cancel}>{t('Cancelar lote')}</Button>
    </>}
    <ErrorText>{error}</ErrorText>
    <Button variant="secondary" disabled={busy} onPress={goBack}>{t(spots.length ? 'Voltar' : 'Cancelar')}</Button>
  </>, { back: { onPress: goBack, disabled: busy } });
}

function InviteQr({ url }: { url: string }) {
  const { width } = useWindowDimensions();
  const qr = createQr(0, 'M');
  qr.addData(url);
  qr.make();
  const count = qr.getModuleCount();
  const unit = Math.max(2, Math.floor(Math.min(width - 56, 320) / (count + 8)));
  const size = (count + 8) * unit;
  const runs = [];
  for (let row = 0; row < count; row++) {
    let start = 0;
    while (start < count) {
      if (!qr.isDark(row, start)) { start++; continue; }
      let end = start + 1;
      while (end < count && qr.isDark(row, end)) end++;
      runs.push(<View key={row + '/' + start} style={[styles.module, {
        top: (row + 4) * unit, left: (start + 4) * unit, width: (end - start) * unit, height: unit,
      }]} />);
      start = end;
    }
  }
  return <View accessible accessibilityRole="image" accessibilityLabel={t('QR code do convite')}
    style={[styles.qr, { width: size, height: size }]}>{runs}</View>;
}

export function PrivateInviteEditor({ market, date, dates, cancel, done, scrollToTop }: ToolProps) {
  const [draft, setDraft] = useState(() => initialTerms(date.id, market.schedule));
  const [linkType, setLinkType] = useState<'unique' | 'general'>('general');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [link, setLink] = useState<string>();
  const [qr, setQr] = useState(false);
  const [copied, setCopied] = useState(false);
  const request = useRef<{ id: string; body: string; token: string }>(undefined);
  const terms = termsForSubmit(draft, dates, market);

  async function create() {
    if (!terms || busy) return;
    Keyboard.dismiss();
    setBusy(true);
    setError('');
    const body = JSON.stringify([terms, linkType]);
    try {
      if (request.current?.body !== body) {
        const bytes = await getRandomBytesAsync(32);
        const token = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
        request.current = { id: randomUUID(), body, token };
      }
      const { id, token } = request.current;
      await api.createPrivateInviteLink(market.id, id, terms, token, linkType);
      setLink(inviteUrl(token));
      scrollToTop();
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  if (link) return <>
    <SectionHeading>{t('Convite criado')}</SectionHeading>
    <Text style={ui.label}>{t(linkType === 'general' ? 'Link geral' : 'Link de uso único')}</Text>
    <Text style={ui.body}>{t(linkType === 'general'
      ? 'O link vale por até 7 dias. Cada expositor envia uma solicitação e só participa após sua aprovação.'
      : 'O link vale por até 7 dias e pode ser aceito uma vez.')}</Text>
    <Button icon="whatsapp" onPress={() => {
      setError('');
      const message = t('Convite para participar de {0} no ComaBem', market.name) + '\n' + link;
      void Linking.openURL('https://wa.me/?text=' + encodeURIComponent(message))
        .catch(() => setError(t('Não foi possível abrir o WhatsApp.')));
    }}>{t('Compartilhar no WhatsApp')}</Button>
    <Button variant="secondary" onPress={() => {
      void Clipboard.setStringAsync(link).then(success => {
        setCopied(success);
        if (!success) setError(t('Selecione o link abaixo para copiar.'));
      }).catch(() => setError(t('Selecione o link abaixo para copiar.')));
    }}>{t(copied ? 'Link copiado' : 'Copiar link')}</Button>
    <Text selectable style={ui.small}>{link}</Text>
    <Button variant="secondary" onPress={() => setQr(true)}>{t('Mostrar QR code')}</Button>
    {qr && <Sheet title={t('QR code do convite')} onClose={() => setQr(false)}><InviteQr url={link} /></Sheet>}
    <ErrorText>{error}</ErrorText>
    <Button variant="secondary" onPress={done}>{t('Concluir')}</Button>
  </>;

  return <View style={styles.inviteForm}>
    <Text style={ui.label}>{market.name}</Text>
    <View style={styles.inviteDates}>
      <Text style={ui.label}>{t('Tipo de link')}</Text>
      <View style={circuit.row}>
        <Chip label={t('Link de uso único')} selected={linkType === 'unique'} onPress={() => setLinkType('unique')} />
        <Chip label={t('Link geral')} selected={linkType === 'general'} onPress={() => setLinkType('general')} />
      </View>
      <Text style={ui.small}>{t(linkType === 'general'
        ? 'Vários expositores podem solicitar participação. Você aprova ou recusa cada solicitação no elenco.'
        : 'Um expositor pode aceitar. A participação é confirmada sem outra aprovação.')}</Text>
    </View>
    <View style={styles.inviteDates}>
      <TermsFields compact market={market} dates={dates} draft={draft} change={setDraft} showNote={false} />
    </View>
    <ErrorText>{error}</ErrorText>
    <Button busy={busy} disabled={!terms} onPress={() => void create()}>{t('Criar link de convite')}</Button>
    <Button variant="secondary" disabled={busy} onPress={cancel}>{t('Cancelar')}</Button>
  </View>;
}

export function PrivateInvites({ marketId, revision, open, manageRequests }: {
  marketId?: string; revision: number; open?: (invite: PrivateInvite) => void; manageRequests?: () => void;
}) {
  const load = useCallback((signal: AbortSignal) => api.privateInvites(marketId ?? null, signal), [marketId]);
  const invitations = useResource(load, revision);
  const [revoking, setRevoking] = useState<string>();
  const [error, setError] = useState('');
  async function revoke(id: string) {
    if (revoking) return;
    setRevoking(id); setError('');
    try { await api.decidePrivateInvite(id, 'revoke'); invitations.reload(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setRevoking(undefined); }
  }

  return <>
    <NetworkState {...invitations} retry={invitations.reload} />
    <ErrorText>{error}</ErrorText>
    {invitations.value?.length === 0 && <Empty icon="email-outline" title={t('Nenhum convite')} body={t('Os convites aparecerão aqui.')} />}
    <CardList>{invitations.value?.map(invite => <Panel key={invite.id}>
      <Text style={ui.label}>{marketId ? invite.vendor ?? t(invite.link_type === 'general' ? 'Link geral' : 'Link de uso único') : invite.market}</Text>
      <Text style={ui.small}>{t(!marketId && invite.request_status ? inviteRequestStatuses[invite.request_status] : inviteStatuses[invite.status])}</Text>
      {marketId ? <>
        <CategoryTags values={[invite.category]} />
        <TermsSummary dates={invite.dates} schedule={invite.cadence} fee={invite.fee_cents} frequency={invite.fee_frequency}
          city={invite.city} note={invite.note} />
        {!!invite.pending_requests && manageRequests && <Button variant="secondary" icon="clock-outline" onPress={manageRequests}>
          {t('Revisar solicitações ({0})', invite.pending_requests)}
        </Button>}
        {invite.status === 'pending' && <Button variant="danger" busy={revoking === invite.id} disabled={!!revoking && revoking !== invite.id}
          onPress={() => void revoke(invite.id)}>{t('Revogar convite')}</Button>}
      </> : <Button variant="secondary" onPress={() => open?.(invite)}>{t('Ver convite')}</Button>}
    </Panel>)}</CardList>
  </>;
}

export function InviteDetails({ invite, token, signedIn, vendorRole, login, selectRole, register, done, dismiss }: {
  invite?: PrivateInvite; token?: string; signedIn: boolean; vendorRole: boolean;
  login: () => void; selectRole: () => void; register: (reference: InviteReference) => void;
  done: (invite: PrivateInvite, accepted: boolean) => void; dismiss: () => void;
}) {
  const loadInvite = useCallback((signal: AbortSignal) => token ? api.privateInvite(token, signal) : Promise.resolve(invite),
    [token, invite]);
  const result = useResource(loadInvite, vendorRole ? 2 : signedIn ? 1 : 0);
  const current = result.value;
  const loadBusinesses = useCallback((signal: AbortSignal) => api.mine(signal), []);
  const businesses = useResource(loadBusinesses, 0, !!current && current.status === 'pending' && !current.request_status && vendorRole && !current.vendor_id);
  const eligible = current && businesses.value?.vendors.filter(item => item.published &&
    (current.category === 'any' || current.category === 'other' || (item.categories ?? [item.category]).includes(current.category)) &&
    current.dates.every(date => (!item.available_from || date.day >= item.available_from) && (!item.available_until || date.day <= item.available_until)));
  const [chosen, setChosen] = useState<string>();
  const [busy, setBusy] = useState<'accept' | 'decline'>();
  const [error, setError] = useState('');
  const selected = chosen ?? (eligible?.length === 1 ? eligible[0].id : undefined);

  async function decide(action: 'accept' | 'decline') {
    if (!current || busy) return;
    setBusy(action); setError('');
    try {
      await api.decidePrivateInvite(current.id, action, selected, token);
      done(current, action === 'accept');
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(undefined); }
  }

  return <>
    <NetworkState {...result} retry={result.reload} />
    {!result.loading && !result.error && !current && <Empty title={t('Convite indisponível')}
      body={t('Este convite expirou ou não está mais disponível.')} />}
    {current && <Panel>
      <SectionHeading>{current.market}</SectionHeading>
      <Text style={ui.body}>{cityLabel(current.city)} · {t(inviteStatuses[current.status])}</Text>
      {current.link_type === 'general' && <Text style={ui.label}>{t(current.request_status
        ? inviteRequestStatuses[current.request_status] : 'A participação depende da aprovação do organizador.')}</Text>}
      {!!current.vendor && <Text style={ui.label}>{current.vendor}</Text>}
      <CategoryTags values={[current.category]} />
      <TermsSummary dates={current.dates} schedule={current.cadence} fee={current.fee_cents} frequency={current.fee_frequency}
        city={current.city} note={current.note} />
    </Panel>}
    {current?.status === 'pending' && !current.request_status && (!signedIn ? <Button onPress={login}>{t('Entrar para responder')}</Button>
      : !vendorRole ? <Button onPress={selectRole}>{t('Trocar para o perfil de expositor')}</Button> : <>
        {!current.vendor_id && <NetworkState {...businesses} retry={businesses.reload} />}
        {!!eligible?.length && <SectionHeading>{t('Escolha o negócio')}</SectionHeading>}
        {eligible?.length === 0 && businesses.value?.vendors.length ? <Text style={ui.body}>
          {t('Nenhum dos seus negócios atende às datas e à categoria do convite.')}
        </Text> : null}
        {eligible?.map(item => <Chip key={item.id} label={item.name} selected={selected === item.id} onPress={() => setChosen(item.id)} />)}
        {(current.vendor_id || !!eligible?.length) && <Button busy={busy === 'accept'}
          disabled={!!busy || (!current.vendor_id && !selected)} onPress={() => void decide('accept')}>
          {t(current.link_type === 'general' ? 'Solicitar participação' : 'Aceitar convite')}</Button>}
        {!current.vendor_id && businesses.value && <Button variant={eligible?.length ? 'secondary' : 'primary'} disabled={!!busy}
          onPress={() => register({ id: current.id, token })}>
          {t(current.link_type === 'general' ? 'Cadastrar negócio e solicitar participação' : 'Aceitar e cadastrar meu negócio')}</Button>}
        <Button variant="secondary" busy={busy === 'decline'} disabled={!!busy && busy !== 'decline'}
          onPress={() => void decide('decline')}>{t('Recusar convite')}</Button>
      </>)}
    {(current?.status === 'accepted' || current?.request_status === 'confirmed') && <Button onPress={() => done(current!, true)}>{t('Ver feira')}</Button>}
    <ErrorText>{error}</ErrorText>
    <Button variant="secondary" disabled={!!busy} onPress={dismiss}>{t('Fechar')}</Button>
  </>;
}

const styles = StyleSheet.create({
  inviteForm: { gap: 10 },
  inviteDates: { gap: 8, backgroundColor: color.white, borderWidth: 1, borderColor: color.border, borderRadius: 18, padding: 12 },
  compactFee: { gap: 8, paddingTop: 12, marginTop: 4, borderTopWidth: 1, borderTopColor: color.border },
  categoryOptions: { gap: 2 },
  categoryOption: { flexDirection: 'row', alignItems: 'center', minHeight: 60, gap: 10,
    paddingHorizontal: 12, paddingVertical: 12, borderRadius: 12 },
  categoryOptionLabel: { flex: 1 },
  categoryOptionSelected: { backgroundColor: color.light },
  selectedCategories: { backgroundColor: color.white, borderColor: color.green, borderWidth: 1,
    borderRadius: 18, padding: 12, gap: 8 },
  additionalInformation: { flexDirection: 'row', alignItems: 'center', minHeight: 64, gap: 10,
    padding: 12, borderRadius: 18, borderWidth: 1, borderColor: color.green, backgroundColor: color.light },
  additionalInformationLabel: { flex: 1, gap: 3 },
  additionalInformationHint: { color: color.green, fontSize: 13 },
  additionalInformationToggle: { width: 36, height: 36, borderRadius: 18, backgroundColor: color.white,
    alignItems: 'center', justifyContent: 'center' },
  quantityRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  quantityControl: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  quantityInput: { width: 68, textAlign: 'center', fontWeight: '700' },
  feeRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  feeColumn: { flex: 1, minWidth: 104 },
  frequencySegments: { flex: 2, minWidth: 0, maxWidth: 360, flexDirection: 'row', borderRadius: 27, overflow: 'hidden',
    borderColor: color.border, borderWidth: 1, backgroundColor: color.surface },
  frequencySegment: { flexGrow: 1, flexShrink: 1, minWidth: 44, minHeight: 52, paddingHorizontal: 5, paddingVertical: 5,
    alignItems: 'center', justifyContent: 'center' },
  frequencyDivider: { borderLeftWidth: 1, borderLeftColor: color.border },
  frequencySelected: { backgroundColor: color.green, borderLeftColor: color.green },
  frequencyLabel: { textAlign: 'center' },
  qr: { alignSelf: 'center', backgroundColor: '#fff', position: 'relative' },
  module: { backgroundColor: '#000', position: 'absolute' },
});
