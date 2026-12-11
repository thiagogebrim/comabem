import { displayDate, displayDistance, locale, t } from './circuito-language';
import type { DiscoveryLocation } from './circuito-discovery-location';
import { PhotoGallery } from './gallery';
import { Children, useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';

import { ActivityIndicator, Image, Keyboard, Linking, Pressable, ScrollView, StyleSheet, Text, View, type ViewProps } from 'react-native';

import { categories, errorMessage, type Category, type OpeningCategory, type Profile, type Rating } from './circuito-api';

import { cityTimeZone, loadCityCatalog, localCities } from './locations';
import { usStateNames } from './census-locality';
import { dfRegion, dfRegions, federalDistrictCityId } from './df-regions';

import { cityCountry, cityLabel, displayCircuitoPhone, formatPriceInput, normalizePriceInput, normalizeSearch, parsePrice, photoUri, type City, type Country } from './model';

import { Avatar, Button, Chip, color, ErrorText, Field, Icon, IconButton, type IconName, PickerField, SectionHeading, Sheet, styles as ui, useCompactLayout } from './ui';

export type RenderPage = (body: ReactNode, header?: {
  title?: string;
  back?: { onPress: () => void; disabled?: boolean };
  summary?: ReactNode;
  profileHero?: ReactNode;
  refreshControl?: ReactElement;
  floatingAction?: ReactNode;
}) => ReactNode;

export const categoryKeys = Object.keys(categories) as Category[];

export const categoryIcons: Record<Category, IconName> = {

  food: 'silverware-fork-knife', retail: 'storefront-outline', crafts: 'palette-outline',

  music: 'music-note-outline', entertainment: 'party-popper', clothing: 'tshirt-crew-outline', other: 'dots-horizontal-circle-outline',

};

const states: Record<string, string> = {

  AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia', CE: 'Ceará',

  DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás', MA: 'Maranhão', MT: 'Mato Grosso',

  MS: 'Mato Grosso do Sul', MG: 'Minas Gerais', PA: 'Pará', PB: 'Paraíba', PR: 'Paraná',

  PE: 'Pernambuco', PI: 'Piauí', RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul',

  RO: 'Rondônia', RR: 'Roraima', SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe', TO: 'Tocantins',

};

const stateOptions = Object.entries(states).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
const usStateOptions = Object.entries(usStateNames).filter(([code]) => !['AS', 'GU', 'MP', 'VI'].includes(code))
  .sort((a, b) => a[1].localeCompare(b[1], 'en-US'));

export const today = (city?: City, useDeviceTime = false) => new Intl.DateTimeFormat('sv-SE', {
  timeZone: useDeviceTime ? undefined : cityTimeZone(city),
}).format(new Date());

export const time = (value = '') => value.slice(0, 5);

export const dateAndTime = (day: string, start: string, end: string) =>

  displayDate(day) + ' · ' + time(start) + '–' + time(end);

export const feeLabel = (fee: number | null, frequency?: string, city?: City) => {
  if (fee == null) return t('Taxa de participação a combinar');
  if (fee === 0) return t('Sem taxa de participação');
  const period = frequency === 'occurrence' ? t(' por ocorrência') : frequency === 'monthly' ? t(' por mês') : '';
  const amount = new Intl.NumberFormat(locale(), { style: 'currency', currency: cityCountry(city) === 'US' ? 'USD' : 'BRL' }).format(fee / 100);
  return t('Taxa de participação: ') + amount + period;
};

export function ParticipationFeeField({ country, value, onChangeText, compact = false }: {
  country: Country; value: string; onChangeText: (value: string) => void; compact?: boolean;
}) {
  const label = t(country === 'US' ? 'Taxa de participação (US$, opcional)' : 'Taxa de participação (R$, opcional)');
  return <Field label={label} inputPlaceholder={compact ? t('Taxa') : undefined} prefix={country === 'US' ? 'US$' : 'R$'} inputMode="decimal" value={value}
    onChangeText={input => {
      const amount = normalizePriceInput(input, country);
      if (amount !== undefined) onChangeText(amount);
    }}
    onBlur={() => {
      const cents = parsePrice(value, country);
      if (cents != null) onChangeText(formatPriceInput(cents, country));
    }} />;
}

export const validTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

export const openUrl = (url: string) => { void Linking.openURL(url).catch(() => undefined); };

export function useResource<T>(load: (signal: AbortSignal) => Promise<T>, refreshKey = 0, enabled = true) {

  const [result, setResult] = useState<{ source: typeof load; revision: number; refreshKey: number; value?: T; error?: string }>();

  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision(value => value + 1), []);
  const current = enabled && result?.source === load && result.revision === revision && result.refreshKey === refreshKey ? result : undefined;
  const loading = enabled && !current;

  useEffect(() => {

    if (!loading) return;
    const controller = new AbortController();
    load(controller.signal).then(value => { if (!controller.signal.aborted) setResult({ source: load, revision, refreshKey, value }); })
      .catch(error => { if (!controller.signal.aborted) setResult({ source: load, revision, refreshKey, error: errorMessage(error) }); });

    return () => controller.abort();

  }, [load, refreshKey, revision, loading]);

  return { value: current?.value, error: current?.error, loading, reload };

}

export function NetworkState({ loading, error, retry }: { loading: boolean; error?: string; retry: () => void }) {

  if (loading) return <ActivityIndicator color={color.green} accessibilityLabel={t('Carregando')} />;

  return error ? <><ErrorText>{error}</ErrorText><Button variant="secondary" onPress={retry}>{t('Tentar novamente')}</Button></> : null;

}

export function usePagedResource<Page extends { items: unknown[]; more: boolean }>(
  load: (offset: number, signal: AbortSignal) => Promise<Page>, refreshKey = 0, enabled = true,
) {
  type Item = Page['items'][number];
  const loadFirst = useCallback((signal: AbortSignal) => load(0, signal), [load]);
  const first = useResource(loadFirst, refreshKey, enabled);
  const base = first.value;
  const [extra, setExtra] = useState<{ base: Page; page: { items: Item[]; more: boolean } }>();
  const [status, setStatus] = useState<{ base: Page; busy: boolean; error?: string }>();
  const active = useRef<{ base: Page; offset: number; controller: AbortController } | null>(null);
  useEffect(() => () => {
    const request = active.current;
    if (!request || request.base !== base) return;
    request.controller.abort();
    active.current = null;
    setStatus(current => current?.base === base && current?.busy ? undefined : current);
  }, [base]);

  const page = extra?.base === base ? extra?.page : undefined;
  const items: Item[] | undefined = page?.items ?? base?.items;
  const more = page?.more ?? base?.more ?? false;
  const current = status?.base === base ? status : undefined;

  async function loadMore() {
    if (!base || !items || !more || (active.current?.base === base && active.current.offset === items.length)) return;
    const controller = new AbortController();
    const request = { base, offset: items.length, controller };
    active.current = request;
    setStatus({ base, busy: true });
    try {
      const next = await load(request.offset, controller.signal);
      if (!controller.signal.aborted) {
        setExtra({ base, page: { items: [...items, ...next.items], more: next.more } });
        setStatus({ base, busy: false });
      }
    } catch (failure) {
      if (active.current === request) active.current = null;
      if (!controller.signal.aborted) setStatus({ base, busy: false, error: errorMessage(failure) });
    }
  }

  return { ...first, items, more, loadMore, moreBusy: current?.busy ?? false, moreError: current?.error };
}

export function PhoneField({ value, onChange, business = false, city, country = cityCountry(city) }: {

  value: string; onChange: (value: string) => void; business?: boolean; city?: City; country?: Country;

}) {

  return <Field label={country === 'US' ? t('Telefone (EUA)') : business ? t('WhatsApp com DDD') : t('Telefone com DDD')} icon="phone-outline"

    social={business && country === 'BR' ? 'whatsapp' : undefined} value={value} onChangeText={onChange}

    onBlur={() => onChange(displayCircuitoPhone(value, country))} keyboardType="phone-pad" autoComplete="tel" maxLength={24}

    accessibilityHint={country === 'US' ? t('Exemplo: +1 (617) 555-0100') : t('Exemplo: (11) 91234-5678')} />;

}

const cityPageSize = 25;

export function DiscoveryLocationField({ location, onChoose = location.chooseCity, onLocate = location.locate, disabled = false, optional = true }: {
  location: DiscoveryLocation; onChoose?: (city?: City) => void; onLocate?: () => Promise<void>; disabled?: boolean; optional?: boolean;
}) {
  const locating = location.locating || location.waitingForLocation;
  const feedback = locating ? 'Obtendo localização' : location.locationUpdated ? 'Localização atualizada.'
    : location.point ? 'Usando sua localização atual.' : '';
  const place = location.localityName ?? (location.point ? t('Localização atual') : optional && location.allCities ? t('Todas as cidades') : undefined);
  return <>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <CityField city={location.city} label={place} optional={optional} disabled={disabled} onChange={onChoose} />
      </View>
      <IconButton name="crosshairs-gps" label={t('Usar minha localização')} busy={locating} disabled={disabled} onPress={() => void onLocate()} />
    </View>
    {!!feedback && <Text accessibilityLiveRegion="polite" aria-live="polite" style={ui.small}>{t(feedback)}</Text>}
    <ErrorText>{t(location.locationError)}</ErrorText>
  </>;
}

export function CityField({ city, onChange, label = t('Cidade'), optional = false, disabled = false }: {
  city?: City; onChange: (city?: City) => void; label?: string; optional?: boolean; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [country, setCountry] = useState<Country>();
  const [state, setState] = useState('');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(cityPageSize);
  const stateName = country === 'US' ? usStateNames[state] : states[state];
  const countryStates = country === 'US' ? usStateOptions : stateOptions;
  const query = normalizeSearch(search);
  const matchingUf = query.length === 2 && countryStates.some(([code]) => code === query.toUpperCase());
  const stateResults = open && country && !stateName ? countryStates.filter(([code, name]) => matchingUf
    ? code.toLowerCase() === query
    : normalizeSearch(name).includes(query) || code.toLowerCase().startsWith(query)) : [];
  const loadCatalog = useCallback(() => loadCityCatalog(country), [country]);
  const catalog = useResource(loadCatalog, 0, open && !!stateName && country === 'US');
  const availableCities = open && stateName && !catalog.loading && !catalog.error ? localCities(state, country) : [];
  const dfCity = country === 'BR' && state === 'DF'
    ? availableCities.find(item => item.id === federalDistrictCityId) : undefined;
  const selectedDf = city?.id === federalDistrictCityId;
  const selectedRegion = selectedDf ? dfRegion(city.dfRegionId) : undefined;
  const fieldLabel = selectedDf ? (selectedRegion ? selectedRegion.name + ' · DF' : t('Todo o DF'))
    : city ? cityLabel(city) : label === t('Cidade') ? t('Escolher cidade') : label;
  const regionResults = dfCity ? dfRegions.filter(item => normalizeSearch(item.name).includes(query)) : [];
  const cityResults = query ? availableCities.filter(item => normalizeSearch(item.name).includes(query))
    : city && city.state === state ? [city, ...availableCities.filter(item => item.id !== city.id)]
    : availableCities;

  function changeState(nextState = '') {
    Keyboard.dismiss();
    setState(nextState);
    setSearch('');
    setLimit(cityPageSize);
  }

  function changeCountry(next?: Country) {
    setCountry(next);
    changeState();
  }

  function showPicker() {
    setCountry(city ? cityCountry(city) : undefined);
    changeState(city?.state ?? '');
    setOpen(true);
  }

  function choose(next?: City) {
    Keyboard.dismiss();
    setOpen(false);
    onChange(next);
  }

  return <View style={ui.field}>
    <PickerField icon="map-marker-outline" value={fieldLabel}
      expanded={open} disabled={disabled} onPress={showPicker} />

    {open && <Sheet title={dfCity ? t('Região administrativa') : stateName ? t('Escolher cidade') : country ? t('Escolher estado') : t('Escolher país')} onClose={() => setOpen(false)}
      contentKey={country + '/' + state}
      controls={<>
        {stateName ? <View style={styles.locationContext}>
          <View style={styles.locationState}><Text style={styles.locationCode}>{state}</Text></View>
          <Text style={[ui.label, styles.locationName]}>{stateName}</Text>
          <Pressable accessibilityRole="button" onPress={() => changeState()}
            style={({ pressed }) => [styles.changeState, pressed && ui.pressed]}>
            <Text style={styles.changeStateLabel}>{t('Trocar estado')}</Text>
          </Pressable>
        </View> : country && <View style={styles.locationContext}>
          <Text style={[ui.label, styles.locationName]}>{country === 'US' ? t('Estados Unidos') : t('Brasil')}</Text>
          <Pressable accessibilityRole="button" onPress={() => changeCountry()}
            style={({ pressed }) => [styles.changeState, pressed && ui.pressed]}>
            <Text style={styles.changeStateLabel}>{t('Trocar país')}</Text>
          </Pressable>
        </View>}
        {country && <Field key={state} icon="magnify" label={dfCity ? t('Buscar região') : stateName ? t('Buscar cidade') : t('Buscar estado ou sigla')}
          autoCorrect={false} returnKeyType="search" value={search}
          onChangeText={value => { setSearch(value); setLimit(cityPageSize); }} />}
      </>}
      footer={optional && !dfCity && <Button variant="secondary" onPress={() => choose()}>{t('Todas as cidades')}</Button>}>
      {!country ? <View>
        <CityPickerOption name={t('Brasil')} code="BR" onPress={() => changeCountry('BR')} />
        <CityPickerOption name={t('Estados Unidos')} code="US" onPress={() => changeCountry('US')} />
      </View> : dfCity ? <>
        <CityPickerOption name={t('Todo o DF')} selected={selectedDf && !selectedRegion} onPress={() => choose(dfCity)} />
        {regionResults.length === 0 && <Text accessibilityLiveRegion="polite" aria-live="polite" style={ui.body}>
          {t('Nenhuma região encontrada.')}
        </Text>}
        {regionResults.map(item => <CityPickerOption key={item.id} name={item.name} selected={item.id === selectedRegion?.id}
          onPress={() => choose({ ...dfCity, dfRegionId: item.id })} />)}
      </> : stateName ? <>
        {(catalog.loading || catalog.error) && <NetworkState {...catalog} retry={catalog.reload} />}
        {catalog.loading || catalog.error ? null : cityResults.length === 0 ? <Text accessibilityLiveRegion="polite" aria-live="polite" style={ui.body}>
          {t('Nenhuma cidade encontrada neste estado.')}
        </Text> : <View>{cityResults.slice(0, limit).map(item =>
          <CityPickerOption key={item.id} name={item.name} selected={item.id === city?.id} onPress={() => choose(item)} />)}</View>}
        {cityResults.length > limit && <Button variant="secondary" onPress={() => setLimit(value => value + cityPageSize)}>
          {t('Mostrar mais cidades')}
        </Button>}
      </> : stateResults.length ? <View>{stateResults.map(([code, name]) =>
        <CityPickerOption key={code} name={name} code={code} onPress={() => changeState(code)} />)}</View>
        : <Text accessibilityLiveRegion="polite" aria-live="polite" style={ui.body}>{t('Nenhum estado encontrado.')}</Text>}
    </Sheet>}
  </View>;
}

function CityPickerOption({ name, code, selected, onPress }: {
  name: string; code?: string; selected?: boolean; onPress: () => void;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={code ? name + ' · ' + code : name}
    aria-pressed={selected} onPress={onPress} style={({ pressed }) => [
      styles.locationOption, selected && styles.selectedLocation, pressed && ui.pressed,
    ]}>
    {code && <View style={styles.locationState}><Text style={styles.locationCode}>{code}</Text></View>}
    <Text style={[ui.label, styles.locationName]}>{name}</Text>
    <Icon name={selected ? 'check-circle-outline' : code ? 'chevron-right' : 'checkbox-blank-circle-outline'}
      size={19} tint={selected ? color.green : color.muted} />
  </Pressable>;
}

export function CategoryField({ value, onChange, optional = false, allLabel = t('Todas') }: {

  value?: Category; onChange: (value?: Category) => void; optional?: boolean; allLabel?: string;

}) {

  return <View style={ui.field}><SectionHeading>{t('Categoria')}</SectionHeading>

    <View style={styles.row}>

      {optional && <Chip icon="shape-outline" label={allLabel} selected={!value} onPress={() => onChange()} />}

      {categoryKeys.map(key => <Chip key={key} icon={categoryIcons[key]} label={t(categories[key])} selected={key === value} onPress={() => onChange(key)} />)}

    </View>

  </View>;

}

function CategoryTag({ category }: { category: OpeningCategory }) {
  return <View style={styles.categoryTag}>
    <Icon name={category === 'any' ? 'shape-outline' : categoryIcons[category]} size={15} tint={color.goldInk} />
    <Text style={styles.tag}>{category === 'any' ? t('Qualquer categoria') : t(categories[category])}</Text>
  </View>;
}

export function CategoryTags({ values, summarize = false }: { values: readonly OpeningCategory[]; summarize?: boolean }) {
  const remaining = summarize && values.length > 3 ? values.length - 2 : 0;
  return <View style={styles.categoryTags}>
    {(remaining ? values.slice(0, 1) : values).map(category => <CategoryTag key={category} category={category} />)}
    {remaining > 0 && <View style={styles.categoryTagPair}>
      <CategoryTag category={values[1]} />
      <View style={[styles.categoryTag, styles.categoryTagCount]}>
        <Text accessibilityLabel={t('{0} categorias adicionais', remaining)} style={styles.tag}>+{remaining}</Text>
      </View>
    </View>}
  </View>;
}

export function SubcategoryTags({ values }: { values: string[] }) {
  if (!values.length) return null;
  return <View style={styles.categoryTags}>{values.map(label => <View key={label} style={styles.categoryTag}>
    <Text style={styles.tag}>{t(label)}</Text>
  </View>)}</View>;
}

export function PhotoStrip({ photos }: { photos?: string[] }) {
  const [selected, setSelected] = useState<number>();
  return photos?.length ? <>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
      {photos.map((photo, index) => <Pressable key={index} accessibilityRole="button" accessibilityLabel={t('Abrir foto ') + (index + 1)} onPress={() => setSelected(index)}>
        <Image resizeMode="cover" source={{ uri: photoUri(photo) }} style={styles.photo} />
      </Pressable>)}
    </ScrollView>
    {selected !== undefined && <PhotoGallery photos={photos} initialIndex={selected} close={() => setSelected(undefined)} />}
  </> : null;
}

export function ProfileSummary({ item, distance, showCategories = true, showInstagram = true, photoClickable = false, nameAsHeading = false }: {
  item: Profile; distance?: number | null; showCategories?: boolean; showInstagram?: boolean; photoClickable?: boolean; nameAsHeading?: boolean;
}) {
  const [viewingPhoto, setViewingPhoto] = useState(false);
  const galleryPhotos = [...(item.cover ? [item.cover] : []), ...(item.photos ?? [])];
  return <View style={styles.profileSummary}>
    <View style={styles.profileRow}>
      <Avatar name={item.name} photo={item.cover} size={62} onPress={photoClickable && galleryPhotos.length ? () => setViewingPhoto(true) : undefined} />
      <View style={styles.profileInfo}>
        <Text accessibilityRole={nameAsHeading ? 'header' : undefined} style={styles.profileName}>{item.name}</Text>
        <RatingSummary value={item.rating} />
        <View style={styles.profileMeta}>
          <View style={styles.locationMeta}><Icon name="map-marker-outline" size={15} tint={color.muted} />
            <Text style={ui.small}>{cityLabel(item.city)}{distance != null ? ' · ' + displayDistance(distance) : ''}</Text>
          </View>
          {showCategories && <CategoryTags values={item.categories ?? [item.category]} />}
        </View>
        {showInstagram && !!item.instagram && <View style={styles.instagramMeta}><Icon name="instagram" size={15} tint="#9A2457" /><Text style={ui.small}>@{item.instagram}</Text></View>}
      </View>
    </View>
    {viewingPhoto && <PhotoGallery photos={galleryPhotos} initialIndex={0} close={() => setViewingPhoto(false)} />}
  </View>;
}

export function EntityCard({ item, subtitle, label, onPress }: {
  item: Profile; subtitle?: string; label?: string; onPress: () => void;
}) {
  const compact = useCompactLayout();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={({ pressed }) => [styles.entity, compact && ui.compactSurface, pressed && { opacity: 0.72 }]}>
    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
      <ProfileSummary item={item} />
      {!!subtitle && <View style={styles.entitySubtitle}><Icon name="calendar-blank-outline" size={15} tint={color.muted} /><Text style={ui.small}>{subtitle}</Text></View>}
    </View>
    <View style={styles.entityChevron}><Icon name="chevron-right" size={19} tint={color.green} /></View>
  </Pressable>;
}

export function RatingSummary({ value, compact = false }: { value: Rating; compact?: boolean }) {

  return <View style={styles.row}>

    <View style={styles.stars}>

      {compact ? <Icon name={value.average == null ? 'star-outline' : 'star'} tint={color.goldInk} size={16} /> : [0, 1, 2, 3, 4].map(index => {

        const score = (value.average ?? 0) - index;

        return <Icon key={index} name={score >= 1 ? 'star' : score >= 0.5 ? 'star-half-full' : 'star-outline'} tint={color.goldInk} size={16} />;

      })}

    </View>

    <Text style={ui.small}>{value.average == null ? t('Sem avaliações') :

      value.average.toLocaleString(locale(), { minimumFractionDigits: 1 }) + ' · ' + value.count +

      (value.count === 1 ? t(' avaliação') : t(' avaliações'))}</Text>

  </View>;

}

export function FormActions({ busy, error, onSave, onCancel, label = t('Salvar') }: {

  busy: boolean; error: string; onSave: () => void; onCancel: () => void; label?: string;

}) {

  return <><SectionHeading /><ErrorText>{error}</ErrorText><Button busy={busy} onPress={onSave}>{label}</Button>

    <Button variant="secondary" disabled={busy} onPress={onCancel}>{t('Cancelar')}</Button></>;

}

export function Panel({ children, onLayout }: { children: ReactNode; onLayout?: ViewProps['onLayout'] }) {
  const compact = useCompactLayout();
  return <View style={[styles.panel, compact && ui.compactSurface]} onLayout={onLayout}>{children}</View>;
}

export function CardList({ children, onLayout }: { children: ReactNode; onLayout?: ViewProps['onLayout'] }) {
  const cards = Children.toArray(children);
  return cards.length ? <View style={styles.cardList} onLayout={onLayout}>{cards}</View> : null;
}

export const styles = StyleSheet.create({

  categoryTags: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, flexShrink: 1, minWidth: 0, maxWidth: '100%' },

  categoryTag: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%', flexShrink: 1,
    backgroundColor: color.goldSurface, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4 },
  categoryTagPair: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, minWidth: 0, maxWidth: '100%' },
  categoryTagCount: { flexShrink: 0 },

  locationContext: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  locationOption: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingHorizontal: 8,
    paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: color.border },
  selectedLocation: { backgroundColor: color.light, borderRadius: 10, borderBottomColor: 'transparent' },
  locationState: { minWidth: 37, paddingHorizontal: 6, paddingVertical: 5, alignItems: 'center',
    flexShrink: 0, borderRadius: 8, backgroundColor: color.light },
  locationCode: { color: color.green, fontSize: 12, fontWeight: '800' },
  locationName: { flex: 1, minWidth: 0 },
  changeState: { minHeight: 44, paddingHorizontal: 4, justifyContent: 'center' },
  changeStateLabel: { color: color.green, fontSize: 14, fontWeight: '800' },

  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  cardList: { gap: 6 },

  stars: { flexDirection: 'row', gap: 1 },

  panel: { backgroundColor: color.white, borderWidth: 1, borderColor: color.border, borderRadius: 22,
    paddingHorizontal: 18, paddingVertical: 18, gap: 12,
    shadowColor: color.ink, shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },

  entity: { backgroundColor: color.white, borderWidth: 1, borderColor: color.border, borderRadius: 20,
    paddingHorizontal: 16, paddingVertical: 16, gap: 12, flexDirection: 'row', alignItems: 'center', shadowColor: color.ink,
    shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  entityChevron: { width: 32, height: 32, flexShrink: 0, borderRadius: 16, backgroundColor: color.light, alignItems: 'center', justifyContent: 'center' },
  entitySubtitle: { marginLeft: 75, flexDirection: 'row', alignItems: 'center', gap: 5 },
  profileSummary: { gap: 9 },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 13, paddingVertical: 2 },
  profileInfo: { flex: 1, minWidth: 0, gap: 5 },
  profileName: { color: color.ink, fontSize: 18, lineHeight: 23, fontWeight: '800', letterSpacing: -0.25 },
  profileMeta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  locationMeta: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  instagramMeta: { flexDirection: 'row', alignItems: 'center', gap: 4 },

  cover: { width: 58, height: 58, borderRadius: 12, backgroundColor: color.light, alignItems: 'center', justifyContent: 'center' },

  photo: { width: 96, height: 96, borderRadius: 12, backgroundColor: color.light },

  tag: { color: color.goldInk, fontWeight: '800', fontSize: 12, flexShrink: 1 },

});

