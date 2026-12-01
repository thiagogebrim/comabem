import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Image, Linking, Pressable, StyleSheet, Text, View, type TextInput } from 'react-native';
import { AddressField } from './addresses';
import { addAdDays, adToday, maximumAdDays } from './ad-dates';
import { api } from './api';
import { CategoryFields } from './categories';
import { DateField } from './calendar';
import { MapPicker } from './map';
import { PhotoField, useListingPhotos, useProfilePhotos, useServiceCardPhotos } from './photos';
import {
  categoryLabel, cityLabel, defaultNearbyRadius, displayDate, errorMessage, formatPrice, kindLabels, mapsUrl, nearbyRadii, normalizeInstagram, normalizeSearch, parsePrice, photoUri, priceLabel, priceRates, profileAdDefaults, standardCategory, stateCodes, subcategories, subcategoryOf, validAddress,
  type City, type Filters, type Kind, type Listing, type Location, type Point, type PriceRate, type Profile, type SaveListing, type ServiceCard, type StandardCategory,
} from './model';
import { Avatar, Button, Chip, color, ErrorText, Field, Icon, Sheet, styles as ui } from './ui';

function CityPicker({ state, onPick }: { state: string; onPick: (city: City) => void }) {
  const [cities, setCities] = useState<City[]>([]);
  const [search, setSearch] = useState('');
  const [waiting, setWaiting] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    api.cities(state).then(value => { if (current) setCities(value); })
      .catch(failure => { if (current) setError(errorMessage(failure)); })
      .finally(() => { if (current) setWaiting(false); });
    return () => { current = false; };
  }, [state, attempt]);
  const query = normalizeSearch(search);
  const matching = cities.filter(city => normalizeSearch(city.name).includes(query));
  return <>
    <Field label="Buscar cidade" value={search} onChangeText={setSearch} placeholder="Nome do município" />
    {waiting && <ActivityIndicator color={color.green} />}
    {error && <><ErrorText>{error}</ErrorText><Button onPress={() => {
      setWaiting(true);
      setError('');
      setAttempt(value => value + 1);
    }}>Tentar de novo</Button></>}
    {!waiting && !error && !matching.length && <Text style={ui.body}>Nenhuma cidade encontrada.</Text>}
    {!waiting && matching.slice(0, 30).map(city => (
      <Pressable key={city.id} accessibilityRole="button" style={styles.option} onPress={() => onPick(city)}>
        <Text style={styles.optionText}>{city.name}</Text><Icon name="chevron-right" size={18} />
      </Pressable>
    ))}
    {matching.length > 30 && <Text style={ui.small}>Digite mais letras para ver outras cidades.</Text>}
  </>;
}

function States({ selected, onPick }: { selected?: string; onPick: (value: string) => void }) {
  return <View style={styles.wrap}>
    {stateCodes.map(state => <Chip key={state} label={state} selected={selected === state} onPress={() => onPick(state)} />)}
  </View>;
}

export function FilterSheet({ filters, defaultCities, onApply, onClose }:
  { filters: Filters; defaultCities: City[]; onApply: (value: Filters) => void; onClose: () => void }) {
  const [draft, setDraft] = useState(filters);
  const [state, setState] = useState<string>();
  const cities = draft.cities ?? defaultCities;
  const states = draft.states ?? [];
  const radius = draft.radiusKm ?? defaultNearbyRadius;
  return <Sheet title="Filtros" onClose={onClose} footer={
    <Button onPress={() => onApply(draft)}>Aplicar filtros</Button>
  }>
    <CategoryFields label="Categoria" optional category={draft.category} subcategory={draft.subcategory}
      onChange={(category, subcategory) => setDraft({ ...draft, category, subcategory })} />
    <Text accessibilityRole="header" style={ui.sectionTitle}>Localizações</Text>
    <View style={styles.wrap}>
      <Chip label="Todo o Brasil" selected={!cities.length && !states.length}
        onPress={() => setDraft({ ...draft, cities: [], states: [] })} />
      {!!defaultCities.length && <Chip label="Usar cidades dos cadastros" selected={draft.cities === undefined && !states.length}
        onPress={() => setDraft({ ...draft, cities: undefined, states: undefined, radiusKm: undefined })} />}
    </View>
    {(cities.length > 0 || states.length > 0) && <View style={styles.wrap}>
      {cities.map(city => <Chip key={city.id} label={cityLabel(city) + ' ×'} selected
        onPress={() => setDraft({ ...draft, cities: cities.filter(item => item.id !== city.id) })} />)}
      {states.map(code => <Chip key={code} label={'Estado de ' + code + ' ×'} selected
        onPress={() => setDraft({ ...draft, states: states.filter(item => item !== code) })} />)}
    </View>}
    {cities.length > 0 && <>
      <Text style={ui.label}>Distância de cada cidade</Text>
      <View style={styles.wrap}>
        {nearbyRadii.map(km => <Chip key={km} label={km === 0 ? 'Somente as cidades' : 'Até ' + km + ' km'}
          selected={radius === km} onPress={() => setDraft({ ...draft, radiusKm: km })} />)}
      </View>
      {radius > 0 && <Text style={ui.small}>Inclui cidades próximas, mesmo em outros estados.</Text>}
    </>}
    <Text style={ui.label}>Adicionar cidade ou estado</Text>
    <States selected={state} onPick={setState} />
    {state && <>
      {!states.includes(state) && <Button variant="secondary" onPress={() => setDraft({
        ...draft, cities, states: [...states, state],
      })}>Adicionar todo o estado de {state}</Button>}
      <CityPicker key={state} state={state} onPick={city => {
        if (cities.length < 400 && !cities.some(item => item.id === city.id)) setDraft({ ...draft, cities: [...cities, city] });
      }} />
    </>}
    <Button variant="secondary" onPress={() => setDraft({ cities: [], states: [] })}>Limpar filtros</Button>
  </Sheet>;
}

export function LocationField({ opening, cityOnly = false, cities, location, savedProfiles, onChange }: {
  opening: boolean; cityOnly?: boolean; cities: City[]; location: Location | null; savedProfiles: Profile[]; onChange: (cities: City[], location: Location | null) => void;
}) {
  const [picking, setPicking] = useState(false);
  const [state, setState] = useState<string>();
  const [selected, setSelected] = useState<City>();
  const [editingCity, setEditingCity] = useState<number>();
  const [choice, setChoice] = useState<'address' | 'pin'>('address');
  const [address, setAddress] = useState('');
  const [pin, setPin] = useState<Point | null>(null);
  const [error, setError] = useState('');
  const mapCity = cities.find(city => city.id === location?.cityId) ?? cities[0];
  const savedPlaces = savedProfiles.flatMap(profile => {
    const saved = profile.location;
    const city = profile.cities.find(item => item.id === saved?.cityId);
    return city && saved?.address ? [{ id: profile.id, name: profile.name, city, address: saved.address }] : [];
  }).slice(0, 5);

  function open(existing?: City) {
    const current = existing?.id === location?.cityId ? location : null;
    setEditingCity(existing?.id);
    setState(existing?.state);
    setSelected(existing);
    setAddress(current?.address ?? '');
    setPin(current?.point ?? null);
    setChoice(current?.point ? 'pin' : 'address');
    setError('');
    setPicking(true);
  }

  function confirm() {
    if (!selected) return;
    const entered = choice === 'address' ? address.trim() : '';
    if (!validAddress(entered)) return setError('Informe um endereço público sem telefone, e-mail ou link.');
    const point = choice === 'pin' ? pin : null;
    const next = opening ? [selected] : [...cities.filter(city => city.id !== selected.id && city.id !== editingCity), selected];
    const confirmed = entered || point ? { cityId: selected.id, address: entered, point } : null;
    const keepExisting = !opening && editingCity === undefined && location && location.cityId !== selected.id;
    onChange(next, confirmed ?? (keepExisting ? location : null));
    setPicking(false);
  }

  return <View style={ui.field}>
    <Text style={ui.label}>{cityOnly ? 'Cidade do serviço' : opening ? 'Localização do serviço' : 'Cidades atendidas'}</Text>
    {cities.length > 0 && <View style={styles.wrap}>
      {cities.map(city => <Chip key={city.id} label={cityLabel(city) + ' ×'} selected
        onPress={() => onChange(cities.filter(item => item.id !== city.id), city.id === location?.cityId ? null : location)} />)}
    </View>}
    {location?.address && <Text style={ui.small}>{location.address}</Text>}
    {location?.point && <Text style={ui.small}>Ponto público marcado no mapa.</Text>}
    {cities.length < (opening ? 1 : 20) &&
      <Button variant="secondary" icon="map-marker-plus-outline" onPress={() => open()}>
        {cityOnly ? 'Escolher cidade' : opening ? 'Escolher localização' : 'Adicionar cidade'}
      </Button>}
    {mapCity && cityOnly && <Button variant="secondary" icon="map-marker-outline" onPress={() => open()}>
      Trocar cidade
    </Button>}
    {mapCity && !cityOnly && <Button variant="secondary" icon="map-outline" onPress={() => open(mapCity)}>
      {location ? 'Editar localização' : 'Informar endereço ou marcar no mapa'}
    </Button>}
    {picking && <Sheet title={cityOnly ? "Escolher cidade" : "Escolher localização"} onClose={() => setPicking(false)} footer={
      <Button disabled={!selected} icon="check" onPress={confirm}>{cityOnly ? "Confirmar cidade" : "Confirmar localização"}</Button>
    }>
      {!selected ? <>
        {savedPlaces.length > 0 && <>
          <Text style={ui.label}>Endereços dos seus cadastros</Text>
          {savedPlaces.map(place => <Pressable key={place.id} accessibilityRole="button" style={styles.option}
            onPress={() => {
              setState(place.city.state);
              setSelected(place.city);
              setAddress(place.address);
              setChoice('address');
              setPin(null);
              setError('');
            }}>
            <Icon name="storefront-outline" size={18} />
            <View style={{ flex: 1 }}>
              <Text style={styles.optionText}>{place.name}</Text>
              <Text style={ui.small}>{cityLabel(place.city)} · {place.address}</Text>
            </View>
          </Pressable>)}
        </>}
        <Text style={ui.label}>Selecione o estado</Text>
        <States selected={state} onPick={setState} />
        {state && <CityPicker key={state} state={state} onPick={city => { setSelected(city); setPin(null); setAddress(''); }} />}
      </> : <>
        <Text style={ui.sectionTitle}>{cityLabel(selected)}</Text>
        <Button variant="secondary" onPress={() => { setSelected(undefined); setPin(null); setAddress(''); setError(''); }}>Trocar cidade</Button>
        {!cityOnly && <><View style={styles.wrap}>
          <Chip label="Digitar endereço" icon="pencil-outline" selected={choice === 'address'} onPress={() => { setChoice('address'); setError(''); }} />
          <Chip label="Marcar no mapa" icon="map-marker-outline" selected={choice === 'pin'} onPress={() => { setChoice('pin'); setError(''); }} />
        </View>
        {choice === 'address' ? <>
          <AddressField key={selected.id} city={selected} value={address} savedProfiles={savedProfiles} onChange={text => { setAddress(text); setError(''); }} />
          {address.trim() && validAddress(address.trim()) && <Button variant="secondary" icon="map-outline"
            onPress={() => void Linking.openURL(mapsUrl({ cityId: selected.id, address: address.trim(), point: null }, [selected]))
              .catch(() => setError('Não foi possível abrir o mapa.'))}>Conferir endereço no Google Maps</Button>}
        </> : <>
          <MapPicker key={selected.id} city={selected} point={pin} onChange={setPin} />
          <Text accessibilityLiveRegion="polite" style={ui.small}>
            {pin ? 'Ponto marcado. Confira se ele fica na cidade selecionada e confirme.' : 'Toque no mapa para marcar um ponto público.'}
          </Text>
          {pin && <Button variant="secondary" onPress={() => setPin(null)}>Remover ponto do mapa</Button>}
        </>}
        <ErrorText>{error}</ErrorText></>}
      </>}
    </Sheet>}
  </View>;
}

export type ServiceSelection = { profileId: string; kind: Kind; index: number };

function servicesForListing(profile: Profile | undefined, kind: Kind): ServiceCard[] {
  const legacy = (kind === 'opening' ? profile?.requestedServices : profile?.services) ?? [];
  return [...(profile?.serviceCards?.filter(card => card.kind === kind) ?? []),
    ...legacy.map(name => ({ kind, name, description: '' }))];
}

function serviceCopy(card?: ServiceCard) {
  const name = card?.name.trim() ?? '';
  const description = card?.description.trim() ?? '';
  return {
    title: card && [...name].length < 3 ? kindLabels[card.kind] + ' — ' + name : name,
    description: card && description && [...description].length < 15
      ? kindLabels[card.kind] + ' — ' + description : description,
  };
}

type FormProps = {
  initial?: Listing; initialPhotos?: string[]; profiles: Profile[]; serviceSelection?: ServiceSelection;
  onSave: (listing: Listing) => void; onRules: () => void; onCancel: () => void;
};
export function EditListingForm(props: FormProps & { initial: Listing }) {
  const { photos, error, retry } = useListingPhotos(props.initial.id, props.initial.photoCount ?? 0);
  if (error) return <><ErrorText>{error}</ErrorText><Button onPress={retry}>Recarregar fotos</Button>
    <Button variant="secondary" onPress={props.onCancel}>Voltar</Button></>;
  if (!photos) return <ActivityIndicator color={color.green} />;
  return <ListingForm {...props} initialPhotos={photos} />;
}

export function ListingForm({ initial, initialPhotos = [], profiles, serviceSelection, onSave, onRules, onCancel }: FormProps) {
  const defaultBusiness = profiles.find(profile => profile.id === (initial?.businessId ?? serviceSelection?.profileId)) ?? (profiles.length === 1 ? profiles[0] : undefined);
  const defaultKind = initial?.kind ?? serviceSelection?.kind ?? (defaultBusiness?.serviceCards?.length ? defaultBusiness.serviceCards[0].kind : 'opening');
  const preselectedService = serviceSelection && defaultBusiness?.id === serviceSelection.profileId
    ? servicesForListing(defaultBusiness, serviceSelection.kind)[serviceSelection.index] : undefined;
  const [serviceIndex, setServiceIndex] = useState(preselectedService ? serviceSelection?.index : undefined);
  const choosingService = !!initial || !preselectedService;
  const showDetails = !!initial || serviceIndex !== undefined;
  const defaults = initial ? undefined : defaultBusiness;
  const [kind, setKind] = useState<Kind>(defaultKind);
  const presetCategory = initial?.category ?? preselectedService?.category ?? defaults?.category;
  const [category, setCategory] = useState<StandardCategory | undefined>(presetCategory ? standardCategory(presetCategory) : undefined);
  const [subcategory, setSubcategory] = useState(presetCategory ? subcategoryOf(presetCategory, initial?.subcategory ?? preselectedService?.subcategory ?? defaults?.subcategory) : undefined);
  const [title, setTitle] = useState(initial?.title ?? serviceCopy(preselectedService).title);
  const [description, setDescription] = useState(initial?.description ?? serviceCopy(preselectedService).description);
  const [review, setReview] = useState<SaveListing>();
  const [checkedText, setCheckedText] = useState(false);
  const titleInput = useRef<ComponentRef<typeof TextInput>>(null);
  const descriptionInput = useRef<ComponentRef<typeof TextInput>>(null);
  const cleanTitle = title.trim();
  const cleanDescription = description.trim();
  const titleLength = [...cleanTitle].length;
  const descriptionLength = [...cleanDescription].length;
  const titleError = titleLength < 3 ? 'Informe um título com pelo menos 3 caracteres.'
    : titleLength > 80 ? 'O título pode ter até 80 caracteres.' : undefined;
  const descriptionError = descriptionLength < 15 ? 'Informe uma descrição com pelo menos 15 caracteres.'
    : descriptionLength > 1500 ? 'A descrição pode ter até 1.500 caracteres.' : undefined;
  const [priceRate, setPriceRate] = useState<PriceRate | null>(initial?.priceRate ?? null);
  const [selectedServices, setSelectedServices] = useState<string[]>([]);
  const [importError, setImportError] = useState('');
  const [priceInputError, setPriceInputError] = useState('');
  const [price, setPrice] = useState(initial?.priceCents == null ? '' : (initial.priceCents / 100).toFixed(2).replace('.', ','));
  const [start, setStart] = useState(initial?.startDate ?? '');
  const [end, setEnd] = useState(initial?.defaultDuration ? '' : initial?.endDate ?? '');
  const initialCities = initial?.cities ?? (preselectedService?.city ? [preselectedService.city] : undefined) ?? (defaultKind === 'opening' ? defaults?.cities.slice(0, 1) : defaults?.cities) ?? [];
  const initialLocation = initial?.location ?? defaults?.location ?? null;
  const [cities, setCities] = useState(initialCities);
  const [formOpenedAt] = useState(() => new Date());
  const startLocked = !!initial?.activeFrom && Date.parse(initial.activeFrom) <= formOpenedAt.getTime();
  const firstDay = adToday(cities, formOpenedAt, startLocked ? initial?.scheduleZone : undefined);
  const lastDay = start ? addAdDays(start, maximumAdDays - 1) : '';
  const [location, setLocation] = useState<Location | null>(
    initialCities.some(city => city.id === initialLocation?.cityId) ? initialLocation : null);
  const [instagram, setInstagram] = useState(initial?.instagram ?? '');
  const [photoOverride, setPhotoOverride] = useState<string[] | undefined>(initial ? initialPhotos : undefined);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [profileId, setProfileId] = useState(defaultBusiness?.id);
  const [rules, setRules] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const opening = kind === 'opening';
  const selectedProfile = profiles.find(profile => profile.id === profileId);
  const availableCards = selectedProfile?.serviceCards?.filter(card => card.kind === kind) ?? [];
  const importableServices = (opening ? selectedProfile?.requestedServices : selectedProfile?.services) ?? [];
  const servicesToSelect = servicesForListing(selectedProfile, kind);
  const selectedService = serviceIndex === undefined ? undefined : servicesToSelect[serviceIndex];
  const business = profileAdDefaults(selectedProfile);
  const displayedCategory = business.category ?? category;
  const displayedSubcategory = business.subcategory ??
    (displayedCategory && subcategory && subcategories[displayedCategory][subcategory] ? subcategory : undefined);
  const displayedInstagram = business.instagram ?? instagram;
  const hasServicePhotos = !initial && !!selectedService?.mediaId && !!selectedService.photoCount;
  const serviceMedia = useServiceCardPhotos(selectedProfile?.id ?? '', selectedService?.mediaId,
    hasServicePhotos ? selectedService.photoCount : 0);
  const profileMedia = useProfilePhotos(selectedProfile?.id ?? '', initial || hasServicePhotos ? 0 : selectedProfile?.photoCount ?? 0);
  const media = hasServicePhotos ? serviceMedia : profileMedia;
  const photos = photoOverride ?? media.photos;
  function applyProfile(profile?: Profile) {
    setProfileId(profile?.id);
    if (!initial) setPhotoOverride(undefined);
    setServiceIndex(undefined);
    if (!initial && profile?.serviceCards?.length) setKind(profile.serviceCards[0].kind);
    setSelectedServices([]);
    setImportError('');
    setInstagram('');
    const nextCities = (opening ? profile?.cities.slice(0, 1) : profile?.cities) ?? [];
    setCities(nextCities);
    setLocation(nextCities.some(city => city.id === profile?.location?.cityId) ? profile?.location ?? null : null);
    setCategory(profile?.category ? standardCategory(profile.category) : undefined);
    setSubcategory(profile?.category ? subcategoryOf(profile.category, profile.subcategory) : undefined);
  }
  function changeKind(next: Kind) {
    if (kind === next) return;
    setKind(next);
    setServiceIndex(undefined);
    setSelectedServices([]);
    setImportError('');
    if (next === 'opening') {
      setCities(value => value.slice(0, 1));
      if (location?.cityId !== cities[0]?.id) setLocation(null);
    } else if (selectedProfile && cities.length === 1 && cities[0].id === selectedProfile.cities[0]?.id) {
      setCities(selectedProfile.cities);
      if (!location) setLocation(selectedProfile.location);
    }
  }

  function selectService(card: ServiceCard, index: number) {
    if (initial) {
      if (!title.trim()) setTitle(card.name);
      if (!description.trim()) setDescription(card.description || card.name);
    } else {
      setServiceIndex(index);
      setPhotoOverride(undefined);
      const copy = serviceCopy(card);
      setTitle(copy.title);
      setDescription(copy.description);
      setCheckedText(false);
      setError('');
    }
    if (card.category || !initial) {
      setCategory(card.category ?? business.category);
      setSubcategory(card.subcategory ?? business.subcategory);
    }
    if (card.city) {
      setCities([card.city]);
      setLocation(selectedProfile?.location?.cityId === card.city.id ? selectedProfile.location : null);
    }
  }

  function changePrice(raw: string) {
    const value = raw.trim().replace(/^R\$\s*/i, '');
    if (!/^[0-9.,]*$/.test(value)) {
      setPriceInputError('Use apenas números. Separe os centavos com uma vírgula.');
      return;
    }
    setPrice(value);
    if (!value) setPriceRate(null);
    setPriceInputError('');
  }

  function importServices() {
    const existing = new Set(description.split(/\r?\n/).map(line => line.trim().toLowerCase()));
    const additions = importableServices.filter(service => selectedServices.includes(service) && !existing.has(service.toLowerCase()));
    const next = [description.trimEnd(), ...additions].filter(Boolean).join('\n');
    if ([...next.trim()].length > 1500) return setImportError('Reduza a descrição antes de importar mais serviços.');
    if (!title.trim() && selectedServices.length === 1 && selectedServices[0].length >= 3) setTitle(selectedServices[0]);
    setDescription(next);
    setSelectedServices([]);
    setImportError('');
  }

  function prepareAd() {
    setError('');
    if (!showDetails) return;
    setCheckedText(true);
    if (titleError || descriptionError) {
      (titleError ? titleInput : descriptionInput).current?.focus();
      return;
    }
    const priceCents = price ? parsePrice(price) : null;
    if (priceInputError || (price && priceCents === null)) {
      setPriceInputError(priceInputError || errorMessage(new Error('invalid_price')));
      return setError('Confira o valor em reais.');
    }
    if (priceRate && priceCents === null) return setError(errorMessage(new Error('invalid_price_rate')));
    if (!start) return setError(errorMessage(new Error('start_date_required')));
    const today = adToday(cities, new Date(), startLocked ? initial?.scheduleZone : undefined);
    if (!startLocked && start < today) return setError(errorMessage(new Error('invalid_dates')));
    const startDate = start;
    const endDate = end || null;
    if (endDate && (endDate < start || endDate > lastDay)) return setError(errorMessage(new Error('listing_duration')));
    if (endDate && endDate < today) return setError(errorMessage(new Error('invalid_dates')));
    const handle = displayedInstagram.trim() ? normalizeInstagram(displayedInstagram) : null;
    if (displayedInstagram.trim() && !handle) return setError('Informe um @usuário ou link de perfil válido do Instagram.');
    if (!selectedProfile) return setError('Selecione seu negócio ou perfil profissional.');
    if (!displayedCategory) return setError('Selecione uma categoria.');
    if (!cities.length) return setError('Selecione uma cidade.');
    if (!rules) return setError('Aceite as regras para publicar.');
    if (!photos) return;
    const input: SaveListing = { id: initial?.id, businessId: selectedProfile.id, serviceId: selectedService?.serviceId, kind, category: displayedCategory, title: cleanTitle,
      description: cleanDescription, startDate, endDate,
      phone: business.phone, cities, acceptRules: rules, instagram: handle, subcategory: displayedSubcategory ?? null, location,
      photos, priceCents, priceRate: priceCents === null ? null : priceRate };
    if (initial) void publish(input);
    else setReview(input);
  }

  async function publish(input: SaveListing) {
    setError('');
    setBusy(true);
    try {
      onSave(await api.save(input));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return <View style={styles.form}>
    <Text accessibilityRole="header" style={ui.heading}>{initial ? 'Editar anúncio' : 'Criar anúncio'}</Text>
    {choosingService && <>
    <View style={styles.wrap}>
      <Chip label={kindLabels.opening} icon="storefront-outline" selected={opening}
        onPress={() => changeKind('opening')} />
      <Chip label={kindLabels.offer} icon="handshake-outline" selected={!opening} onPress={() => changeKind('offer')} />
    </View>
    <View style={ui.field}>
      <Text style={ui.label}>Negócio ou perfil profissional</Text>
      <View style={styles.wrap}>
        {profiles.map(profile => <Chip key={profile.id} label={profile.name} selected={profile.id === profileId}
          onPress={() => { if (profile.id !== profileId) applyProfile(profile); }} />)}
      </View>
      {selectedProfile && <Text style={ui.small}>
        {initial ? 'Dados preenchidos pelo negócio são editados em Meus cadastros. Você pode mudar a localização deste anúncio.'
          : 'Os dados do serviço e do negócio serão exibidos na revisão.'}
      </Text>}
    </View>
    {!initial && selectedProfile && !servicesToSelect.length && <Text style={ui.body}>
      {opening ? 'Cadastre um serviço procurado em Meus cadastros.' : 'Cadastre um serviço oferecido em Meus cadastros.'}
    </Text>}
    {(initial ? availableCards : servicesToSelect).length > 0 && <View style={ui.field}>
      <Text accessibilityRole="header" style={ui.label}>{initial ? 'Importar serviço' : 'Selecione o serviço do anúncio'}</Text>
      {(initial ? availableCards : servicesToSelect).map((card, index) =>
        <Button key={index} variant={serviceIndex === index ? 'primary' : 'secondary'}
          icon={serviceIndex === index ? 'check' : undefined} onPress={() => {
            if (initial || serviceIndex !== index) selectService(card, index);
          }}>{card.name}{card.city ? ' · ' + cityLabel(card.city) : ''}</Button>)}
    </View>}
    {initial && importableServices.length > 0 && <View style={ui.field}>
      <Text style={ui.label}>{opening ? 'Importar serviços procurados' : 'Importar serviços oferecidos'}</Text>
      <View style={styles.wrap}>
        {importableServices.map(service => <Chip key={service} label={service} selected={selectedServices.includes(service)}
          onPress={() => {
            setImportError('');
            setSelectedServices(items => items.includes(service) ? items.filter(item => item !== service) : [...items, service]);
          }} />)}
      </View>
      <Button variant="secondary" icon="download-outline" disabled={!selectedServices.length}
        onPress={importServices}>Importar selecionados</Button>
      <ErrorText>{importError}</ErrorText>
    </View>}
    </>}
    {showDetails ? <>
    <Text accessibilityRole="header" style={ui.sectionTitle}>Valor e datas</Text>
    <DateField label="Data inicial (obrigatória)" value={start} min={firstDay} locked={startLocked}
      onChange={value => {
        setStart(value);
        if (end && (end < value || end > addAdDays(value, maximumAdDays - 1))) setEnd('');
      }} />
    {start && <>
      <DateField label="Último dia (opcional)" optional value={end} min={start > firstDay ? start : firstDay}
        max={lastDay} onChange={setEnd} />
      {!end && <Text style={ui.small}>Sem último dia, o anúncio fica ativo por 24 horas a partir do início.</Text>}
    </>}
    <Text style={ui.small}>O anúncio fica ativo por até 7 dias consecutivos, incluindo o dia inicial.</Text>
    <Field label={priceLabel(kind) + ' (R$)'} value={price} onChangeText={changePrice} inputMode="decimal" keyboardType="decimal-pad"
      maxLength={18} error={priceInputError} placeholder="Opcional · Ex.: 120,00" />
    <View style={ui.field}>
      <Text style={ui.label}>Periodicidade (opcional)</Text>
      <View style={styles.wrap}>
        {priceRates.map(rate => <Chip key={rate.key ?? 'none'} label={rate.label} selected={priceRate === rate.key}
          onPress={() => setPriceRate(rate.key)} />)}
      </View>
    </View>
    {(initial || !selectedService) && <Field label="Título do anúncio" value={title} onChangeText={setTitle} inputRef={titleInput}
      maxLength={160} hint="De 3 a 80 caracteres." error={checkedText ? titleError : undefined}
      placeholder={opening ? 'Ex.: Preciso de eletricista' : 'Ex.: Instalação e reparos elétricos'} />}
    {(initial || !displayedCategory) && <CategoryFields label="Categoria" category={displayedCategory} subcategory={displayedSubcategory}
      categoryLocked={!!(business.category || selectedService?.category)} subcategoryLocked={!!(business.subcategory || selectedService?.subcategory)}
      onChange={(nextCategory, nextSubcategory) => { setCategory(nextCategory); setSubcategory(nextSubcategory); }} />}
    {(initial || !selectedService?.city) && <LocationField opening={opening} cities={cities} location={location} savedProfiles={profiles} onChange={(value, nextLocation) => {
      setCities(value); setLocation(nextLocation);
    }} />}
    {(initial || !selectedService?.description.trim()) && <Field label="Descrição" value={description} onChangeText={setDescription} inputRef={descriptionInput}
      multiline maxLength={3000} error={checkedText ? descriptionError : undefined}
      hint={descriptionLength + (descriptionLength < 15 ? ' de 15 caracteres mínimos' : ' / 1.500 caracteres')}
      placeholder={opening ? 'Explique o serviço de que você precisa.' : 'Conte o que você oferece e como atende.'} />}
    {initial && <Field social="instagram" label="Instagram (opcional)" value={displayedInstagram} onChangeText={setInstagram}
      editable={!business.instagram} style={business.instagram ? { backgroundColor: color.light } : undefined} autoCapitalize="none"
      autoCorrect={false} maxLength={180} placeholder="@seuperfil ou link do perfil" />}
    {photos ? <PhotoField photos={photos} onChange={setPhotoOverride} onWorking={setPhotoBusy} />
      : media.error ? <>
        <ErrorText>{media.error}</ErrorText>
        <Button variant="secondary" onPress={media.retry}>Recarregar fotos</Button>
      </> : <ActivityIndicator color={color.green} />}
    {initial && <Field social="whatsapp" label="WhatsApp com DDD" value={business.phone} editable={false} style={{ backgroundColor: color.light }} />}
    {initial && selectedProfile?.contactEmail && <Field label="E-mail comercial" value={selectedProfile.contactEmail}
      editable={false} style={{ backgroundColor: color.light }} />}
    {initial && selectedProfile && <Text style={ui.small}>Os dados de contato vêm do cadastro selecionado.</Text>}
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: rules }} onPress={() => setRules(value => !value)} style={styles.option}>
      <Icon name={rules ? 'checkbox-marked' : 'checkbox-blank-outline'} />
      <Text style={styles.optionText}>Li e aceito as regras de publicação.</Text>
    </Pressable>
    <Button variant="secondary" onPress={onRules}>Ler regras de publicação</Button>
    <ErrorText>{error || (checkedText && (titleError || descriptionError) ? 'Confira os campos destacados.' : '')}</ErrorText>
    <Button busy={busy} disabled={!selectedProfile || photoBusy || !photos} onPress={prepareAd}>{initial ? 'Salvar alterações' : 'Revisar anúncio'}</Button>
    </> : null}
    <Button variant="secondary" disabled={busy} onPress={onCancel}>Cancelar</Button>
    {review && selectedProfile && <Sheet title="Revisar anúncio" onClose={() => { if (!busy) setReview(undefined); }}
      footer={<>
        <Button busy={busy} onPress={() => void publish(review)}>Confirmar e publicar</Button>
        <Button variant="secondary" disabled={busy} onPress={() => { setReview(undefined); setError(''); }}>Voltar e editar</Button>
      </>}>
      <View style={styles.reviewCard}>
        {!!selectedProfile.avatar && <Avatar photo={selectedProfile.avatar} name={selectedProfile.name} size={58} />}
        <Text style={ui.small}>{kindLabels[review.kind]} · {categoryLabel(review.category, review.subcategory)}</Text>
        <Text accessibilityRole="header" style={ui.sectionTitle}>{review.title}</Text>
        <Text style={ui.label}>{selectedProfile.name}</Text>
        <Text style={ui.body}>{review.cities.map(cityLabel).join(' / ')}</Text>
        {!!review.location?.address && <Text style={ui.body}>{review.location.address}</Text>}
        {!!review.location?.point && <Text style={ui.small}>Localização marcada no mapa</Text>}
        <Text style={ui.body}>{displayDate(review.startDate)}
          {!review.endDate ? ' · 24 horas' : review.endDate !== review.startDate ? ' a ' + displayDate(review.endDate) : ''}</Text>
        {review.priceCents != null && <Text style={ui.label}>{priceLabel(review.kind)} · {formatPrice(review.priceCents, review.priceRate)}</Text>}
        <Text style={ui.body}>{review.description}</Text>
        {!!review.instagram && <Text style={ui.small}>Instagram · @{review.instagram}</Text>}
        {!!review.phone && <Text style={ui.small}>WhatsApp · +{review.phone}</Text>}
        {!!selectedProfile.contactEmail && <Text style={ui.small}>{selectedProfile.contactEmail}</Text>}
        {photos?.map((photo, index) => <Image key={index} accessibilityLabel={'Foto ' + (index + 1) + ' do anúncio'}
          source={{ uri: photoUri(photo) }} resizeMode="contain" style={styles.reviewPhoto} />)}
      </View>
      <ErrorText>{error}</ErrorText>
    </Sheet>}
  </View>;
}

const styles = StyleSheet.create({
  form: { gap: 14 },
  reviewCard: { gap: 9, padding: 16, borderWidth: 1, borderColor: color.border, borderRadius: 16, backgroundColor: color.white },
  reviewPhoto: { width: '100%', height: 200, borderRadius: 10, backgroundColor: color.light },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  option: { minHeight: 45, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: color.white,
    borderWidth: 1, borderColor: color.border, borderRadius: 11, flexDirection: 'row', alignItems: 'center', gap: 8 },
  optionText: { flex: 1, color: color.ink, fontWeight: '600', fontSize: 15 },
});


