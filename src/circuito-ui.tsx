import { PhotoGallery } from './gallery';
import { useEffect, useState, type ReactNode } from 'react';

import { ActivityIndicator, Image, Keyboard, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { categories, errorMessage, type Category, type OpeningCategory, type Profile, type Rating } from './circuito-api';

import { localCities } from './locations';

import { cityLabel, displayBrazilianPhone, displayDate, formatPrice, normalizeSearch, photoUri, type City } from './model';

import { Avatar, Button, Chip, color, ErrorText, Field, Icon, type IconName, PickerField, SectionHeading, Sheet, styles as ui } from './ui';

export type RenderPage = (body: ReactNode, header?: { title?: string; back?: ReactNode }) => ReactNode;

export const categoryKeys = Object.keys(categories) as Category[];

export const categoryIcons: Record<Category, IconName> = {

  food: 'silverware-fork-knife', retail: 'storefront-outline', crafts: 'palette-outline',

  music: 'music-note-outline', entertainment: 'party-popper', other: 'dots-horizontal-circle-outline',

};

const states: Record<string, string> = {

  AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia', CE: 'Ceará',

  DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás', MA: 'Maranhão', MT: 'Mato Grosso',

  MS: 'Mato Grosso do Sul', MG: 'Minas Gerais', PA: 'Pará', PB: 'Paraíba', PR: 'Paraná',

  PE: 'Pernambuco', PI: 'Piauí', RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul',

  RO: 'Rondônia', RR: 'Roraima', SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe', TO: 'Tocantins',

};

const stateOptions = Object.entries(states).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));

export const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());

export const time = (value = '') => value.slice(0, 5);

export const dateAndTime = (day: string, start: string, end: string) =>

  displayDate(day) + ' · ' + time(start) + '–' + time(end);

export const feeLabel = (fee: number | null, frequency?: string) => {
  if (fee == null) return 'Taxa de participação a combinar';
  if (fee === 0) return 'Sem taxa de participação';
  const period = frequency === 'occurrence' ? ' por ocorrência' : frequency === 'monthly' ? ' por mês' : '';
  return 'Taxa de participação: ' + formatPrice(fee) + period;
};

export const validTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

export const openUrl = (url: string) => { void Linking.openURL(url).catch(() => undefined); };

export function useResource<T>(load: () => Promise<T>, refreshKey = 0) {

  const [result, setResult] = useState<{ source: typeof load; revision: number; refreshKey: number; value?: T; error?: string }>();

  const [revision, setRevision] = useState(0);

  useEffect(() => {

    let live = true;

    load().then(value => { if (live) setResult({ source: load, revision, refreshKey, value }); })

      .catch(error => { if (live) setResult({ source: load, revision, refreshKey, error: errorMessage(error) }); });

    return () => { live = false; };

  }, [load, refreshKey, revision]);

  const current = result?.source === load && result.revision === revision && result.refreshKey === refreshKey ? result : undefined;

  return { value: current?.value, error: current?.error, loading: !current, reload: () => setRevision(value => value + 1) };

}

export function NetworkState({ loading, error, retry }: { loading: boolean; error?: string; retry: () => void }) {

  if (loading) return <ActivityIndicator color={color.green} accessibilityLabel="Carregando" />;

  return error ? <><ErrorText>{error}</ErrorText><Button variant="secondary" onPress={retry}>Tentar novamente</Button></> : null;

}

export function PhoneField({ value, onChange, business = false }: {

  value: string; onChange: (value: string) => void; business?: boolean;

}) {

  return <Field label={business ? 'WhatsApp com DDD' : 'Telefone com DDD'} icon="phone-outline"

    social={business ? 'whatsapp' : undefined} value={value} onChangeText={onChange}

    onBlur={() => onChange(displayBrazilianPhone(value))} keyboardType="phone-pad" autoComplete="tel" maxLength={24}

    accessibilityHint="Exemplo: (11) 91234-5678" />;

}

const cityPageSize = 25;

export function CityField({ city, onChange, label = 'Cidade', optional = false }: {
  city?: City; onChange: (city?: City) => void; label?: string; optional?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState('');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(cityPageSize);
  const stateName = states[state];
  const query = normalizeSearch(search);
  const matchingUf = query.length === 2 && states[query.toUpperCase()];
  const stateResults = open && !stateName ? stateOptions.filter(([code, name]) => matchingUf
    ? code.toLowerCase() === query
    : normalizeSearch(name).includes(query) || code.toLowerCase().startsWith(query)) : [];
  const availableCities = open && stateName ? localCities(state) : [];
  const cityResults = query ? availableCities.filter(item => normalizeSearch(item.name).includes(query))
    : city && city.state === state ? [city, ...availableCities.filter(item => item.id !== city.id)]
    : availableCities;

  function changeState(nextState = '') {
    Keyboard.dismiss();
    setState(nextState);
    setSearch('');
    setLimit(cityPageSize);
  }

  function showPicker() {
    changeState(city?.state ?? '');
    setOpen(true);
  }

  function choose(next?: City) {
    Keyboard.dismiss();
    setOpen(false);
    onChange(next);
  }

  return <View style={ui.field}>
    <PickerField icon="map-marker-outline" value={city ? cityLabel(city) : label === 'Cidade' ? 'Escolher cidade' : label}
      expanded={open} onPress={showPicker} />

    {open && <Sheet title={stateName ? 'Escolher cidade' : 'Escolher estado'} onClose={() => setOpen(false)}
      contentKey={state + '/' + query}
      controls={<>
        {stateName ? <View style={styles.locationContext}>
          <View style={styles.locationState}><Text style={styles.locationCode}>{state}</Text></View>
          <Text style={[ui.label, styles.locationName]}>{stateName}</Text>
          <Pressable accessibilityRole="button" onPress={() => changeState()}
            style={({ pressed }) => [styles.changeState, pressed && ui.pressed]}>
            <Text style={styles.changeStateLabel}>Trocar estado</Text>
          </Pressable>
        </View> : <Text style={ui.body}>Selecione um estado para ver suas cidades.</Text>}
        <Field key={state} icon="magnify" label={stateName ? 'Buscar cidade' : 'Buscar estado ou sigla'}
          autoCorrect={false} returnKeyType="search" value={search}
          onChangeText={value => { setSearch(value); setLimit(cityPageSize); }} />
      </>}
      footer={optional && <Button variant="secondary" onPress={() => choose()}>Todas as cidades</Button>}>
      {stateName ? <>
        {cityResults.length === 0 ? <Text accessibilityLiveRegion="polite" aria-live="polite" style={ui.body}>
          Nenhuma cidade encontrada neste estado.
        </Text> : <View>{cityResults.slice(0, limit).map(item =>
          <CityPickerOption key={item.id} name={item.name} selected={item.id === city?.id} onPress={() => choose(item)} />)}</View>}
        {cityResults.length > limit && <Button variant="secondary" onPress={() => setLimit(value => value + cityPageSize)}>
          Mostrar mais cidades
        </Button>}
      </> : stateResults.length ? <View>{stateResults.map(([code, name]) =>
        <CityPickerOption key={code} name={name} code={code} onPress={() => changeState(code)} />)}</View>
        : <Text accessibilityLiveRegion="polite" aria-live="polite" style={ui.body}>Nenhum estado encontrado.</Text>}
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

export function CategoryField({ value, onChange, optional = false, allLabel = 'Todas' }: {

  value?: Category; onChange: (value?: Category) => void; optional?: boolean; allLabel?: string;

}) {

  return <View style={ui.field}><SectionHeading>Categoria</SectionHeading>

    <View style={styles.row}>

      {optional && <Chip icon="shape-outline" label={allLabel} selected={!value} onPress={() => onChange()} />}

      {categoryKeys.map(key => <Chip key={key} icon={categoryIcons[key]} label={categories[key]} selected={key === value} onPress={() => onChange(key)} />)}

    </View>

  </View>;

}

export function CategoryTags({ values }: { values: readonly OpeningCategory[] }) {

  return <View style={styles.categoryTags}>{values.map(category => <View key={category} style={styles.categoryTag}>

    <Icon name={category === 'any' ? 'shape-outline' : categoryIcons[category]} size={15} tint={color.goldInk} />

    <Text style={styles.tag}>{category === 'any' ? 'Qualquer categoria' : categories[category]}</Text>

  </View>)}</View>;

}

export function PhotoStrip({ photos }: { photos?: string[] }) {
  const [selected, setSelected] = useState<number>();
  return photos?.length ? <>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
      {photos.map((photo, index) => <Pressable key={index} accessibilityRole="button" accessibilityLabel={'Abrir foto ' + (index + 1)} onPress={() => setSelected(index)}>
        <Image resizeMode="cover" source={{ uri: photoUri(photo) }} style={styles.photo} />
      </Pressable>)}
    </ScrollView>
    {selected !== undefined && <PhotoGallery photos={photos} initialIndex={selected} close={() => setSelected(undefined)} />}
  </> : null;
}

export function ProfileSummary({ item, showCategories = true, showInstagram = true, photoClickable = false }: {
  item: Profile; showCategories?: boolean; showInstagram?: boolean; photoClickable?: boolean;
}) {
  const [viewingPhoto, setViewingPhoto] = useState(false);
  const galleryPhotos = [...(item.cover ? [item.cover] : []), ...(item.photos ?? [])];
  return <View style={styles.profileSummary}>
    <View style={styles.profileRow}>
      <Avatar name={item.name} photo={item.cover} size={62} onPress={photoClickable && galleryPhotos.length ? () => setViewingPhoto(true) : undefined} />
      <View style={styles.profileInfo}>
        <Text style={styles.profileName}>{item.name}</Text>
        <RatingSummary value={item.rating} />
        <View style={styles.profileMeta}>
          <View style={styles.locationMeta}><Icon name="map-marker-outline" size={15} tint={color.muted} /><Text style={ui.small}>{cityLabel(item.city)}</Text></View>
          {showCategories && <CategoryTags values={item.categories ?? [item.category]} />}
        </View>
        {showInstagram && !!item.instagram && <View style={styles.instagramMeta}><Icon name="instagram" size={15} tint="#9A2457" /><Text style={ui.small}>@{item.instagram}</Text></View>}
      </View>
    </View>
    {viewingPhoto && <PhotoGallery photos={galleryPhotos} initialIndex={0} close={() => setViewingPhoto(false)} />}
  </View>;
}

export function EntityCard({ item, subtitle, showRating, onPress }: {
  item: Profile; subtitle?: string; showRating?: boolean; onPress: () => void;
}) {
  return <Pressable accessibilityRole="button" onPress={onPress}
    style={({ pressed }) => [styles.entity, pressed && { opacity: 0.72 }]}>
    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
      <ProfileSummary item={item} />
      {!!subtitle && <View style={styles.entitySubtitle}><Icon name="calendar-blank-outline" size={15} tint={color.muted} /><Text style={ui.small}>{subtitle}</Text></View>}
    </View>
    <View style={styles.entityChevron}><Icon name="chevron-right" size={19} tint={color.green} /></View>
  </Pressable>;
}

export function RatingSummary({ value }: { value: Rating }) {

  return <View style={styles.row}>

    <View style={styles.stars}>

      {[0, 1, 2, 3, 4].map(index => {

        const score = (value.average ?? 0) - index;

        return <Icon key={index} name={score >= 1 ? 'star' : score >= 0.5 ? 'star-half-full' : 'star-outline'} tint={color.goldInk} size={16} />;

      })}

    </View>

    <Text style={ui.small}>{value.average == null ? 'Sem avaliações' :

      value.average.toLocaleString('pt-BR', { minimumFractionDigits: 1 }) + ' · ' + value.count +

      (value.count === 1 ? ' avaliação' : ' avaliações')}</Text>

  </View>;

}

export function FormActions({ busy, error, onSave, onCancel, label = 'Salvar' }: {

  busy: boolean; error: string; onSave: () => void; onCancel: () => void; label?: string;

}) {

  return <><SectionHeading /><ErrorText>{error}</ErrorText><Button busy={busy} onPress={onSave}>{label}</Button>

    <Button variant="secondary" disabled={busy} onPress={onCancel}>Cancelar</Button></>;

}

export function Panel({ children }: { children: ReactNode }) { return <View style={styles.panel}>{children}</View>; }

export const styles = StyleSheet.create({

  categoryTags: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, flexShrink: 1, minWidth: 0, maxWidth: '100%' },

  categoryTag: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%', flexShrink: 1,
    backgroundColor: color.goldSurface, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4 },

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

  stars: { flexDirection: 'row', gap: 1 },

  panel: { backgroundColor: color.white, borderWidth: 1, borderColor: color.border, borderRadius: 22, padding: 18, gap: 12,
    shadowColor: color.ink, shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },

  entity: { backgroundColor: color.white, borderWidth: 1, borderColor: color.border, borderRadius: 20,
    padding: 16, gap: 12, flexDirection: 'row', alignItems: 'center', shadowColor: color.ink,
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

