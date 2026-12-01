import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { normalizeSearch, type City, type Profile } from './model';
import { color, Field, Icon, styles as ui } from './ui';

type ViaCepAddress = {
  cep?: string; logradouro?: string; bairro?: string; localidade?: string; uf?: string; ibge?: string;
};
type Suggestion = { cep: string; street: string; neighborhood: string };
type SearchResult = { key: string; suggestions: Suggestion[]; unavailable?: boolean };
const cache = new Map<string, { until: number; suggestions: Suggestion[] }>();
const postalCode = /^\d{5}-?\d{3}$/;

function searchPath(value: string, city: City) {
  const street = value.split(',', 1)[0].trim();
  if (postalCode.test(street)) return street.replace('-', '') + '/json/';
  if (street.length < 3 || street.length > 80 || !/\p{L}/u.test(street) || /[:\/@]/.test(street)) return '';
  return [city.state, city.name, street].map(encodeURIComponent).join('/') + '/json/';
}

async function getSuggestions(path: string, city: City, signal: AbortSignal) {
  const key = city.id + '/' + path;
  const existing = cache.get(key);
  if (existing && existing.until > Date.now()) return existing.suggestions;
  const response = await fetch('https://viacep.com.br/ws/' + path, { signal });
  if (!response.ok) throw new Error('address_search_failed');
  const payload: ViaCepAddress | ViaCepAddress[] = await response.json();
  const rows = Array.isArray(payload) ? payload : [payload];
  const suggestions: Suggestion[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row?.cep || !postalCode.test(row.cep) || !row.logradouro?.trim() || seen.has(row.cep)) continue;
    const matchesCity = row.ibge ? row.ibge === String(city.id)
      : row.uf === city.state && normalizeSearch(row.localidade ?? '') === normalizeSearch(city.name);
    if (!matchesCity) continue;
    seen.add(row.cep);
    suggestions.push({ cep: row.cep, street: row.logradouro.trim(), neighborhood: row.bairro?.trim() ?? '' });
    if (suggestions.length === 5) break;
  }
  if (cache.size >= 40) cache.delete(cache.keys().next().value!);
  cache.set(key, { until: Date.now() + 300_000, suggestions });
  return suggestions;
}

function formatAddress(suggestion: Suggestion, number: string) {
  return [suggestion.street, number.trim(), suggestion.neighborhood, suggestion.cep].filter(Boolean).join(', ');
}

export function AddressField({ city, value, onChange, savedProfiles }: {
  city: City; value: string; onChange: (value: string) => void; savedProfiles: Profile[];
}) {
  const [touched, setTouched] = useState(false);
  const [picked, setPicked] = useState<Suggestion>();
  const [number, setNumber] = useState('');
  const [result, setResult] = useState<SearchResult>();
  const search = normalizeSearch(value);
  const saved = savedProfiles.filter(profile => {
    const address = profile.location?.address;
    return profile.location?.cityId === city.id && address && address !== value &&
      (normalizeSearch(profile.name).includes(search) || normalizeSearch(address).includes(search));
  }).slice(0, 5);
  const matchesSavedName = !!search && saved.some(profile => normalizeSearch(profile.name).includes(search));
  const path = touched && !picked && !matchesSavedName ? searchPath(value, city) : '';
  const key = city.id + '/' + path;
  const current = result?.key === key ? result : undefined;

  useEffect(() => {
    if (!path) return;
    let active = true;
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const debounce = setTimeout(() => {
      timeout = setTimeout(() => controller.abort(), 5_000);
      getSuggestions(path, city, controller.signal).then(suggestions => {
        if (active) setResult({ key, suggestions });
      }).catch(() => {
        if (active) setResult({ key, suggestions: [], unavailable: true });
      }).finally(() => clearTimeout(timeout));
    }, 550);
    return () => {
      active = false;
      clearTimeout(debounce);
      clearTimeout(timeout);
      controller.abort();
    };
  }, [city, key, path]);

  return <View style={ui.field}>
    <Field label="Endereço (opcional)" value={value} onChangeText={text => {
      setTouched(true);
      setPicked(undefined);
      onChange(text);
    }} maxLength={160} autoComplete="street-address" placeholder="Digite a rua ou o CEP" />
    {!picked && saved.length > 0 && <>
      <Text style={ui.label}>Endereços dos seus cadastros</Text>
      {saved.map(profile => <Pressable key={profile.id} accessibilityRole="button" style={styles.suggestion}
        onPress={() => {
          setTouched(false);
          setPicked(undefined);
          onChange(profile.location?.address ?? '');
        }}>
        <Icon name="storefront-outline" size={18} />
        <View style={styles.text}>
          <Text style={ui.label}>{profile.name}</Text>
          <Text style={ui.small}>{profile.location?.address}</Text>
        </View>
      </Pressable>)}
    </>}
    {picked && <Field label="Número ou complemento (opcional)" value={number} onChangeText={text => {
      setNumber(text);
      onChange(formatAddress(picked, text));
    }} maxLength={Math.max(0, Math.min(25, 158 - formatAddress(picked, '').length))} placeholder="Ex.: 123, loja 2" />}
    {!picked && path && !current && <Text accessibilityLiveRegion="polite" style={ui.small}>Buscando sugestões de endereço…</Text>}
    {!picked && path && current?.unavailable && <Text accessibilityLiveRegion="polite" style={ui.small}>
      Sugestões indisponíveis. Você pode digitar e confirmar o endereço.
    </Text>}
    {!picked && path && current && !current.unavailable && !current.suggestions.length && <Text style={ui.small}>
      Nenhuma sugestão nesta cidade. Você pode digitar o endereço completo.
    </Text>}
    {!picked && path && current?.suggestions.map(suggestion => <Pressable key={suggestion.cep} accessibilityRole="button" style={styles.suggestion}
      onPress={() => {
        const existingNumber = /^\s*(\d[\w/-]*)/.exec(value.split(',')[1] ?? '')?.[1] ?? '';
        setPicked(suggestion);
        setNumber(existingNumber);
        onChange(formatAddress(suggestion, existingNumber));
      }}>
      <Icon name="map-marker-outline" size={18} />
      <View style={styles.text}>
        <Text style={ui.label}>{suggestion.street}</Text>
        <Text style={ui.small}>{[suggestion.neighborhood, suggestion.cep].filter(Boolean).join(' · ')}</Text>
      </View>
    </Pressable>)}
    <Text style={ui.small}>Busque por rua ou CEP, digite o endereço completo ou confirme apenas a cidade.</Text>
  </View>;
}

const styles = StyleSheet.create({
  suggestion: {
    minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10,
    backgroundColor: color.white, borderWidth: 1, borderColor: color.border, borderRadius: 10,
  },
  text: { flex: 1 },
});

