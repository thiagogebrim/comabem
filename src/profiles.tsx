import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from './api';
import { CategoryFields } from './categories';
import { LocationField, type ServiceSelection } from './forms';
import { categoryLabel, cityLabel, errorMessage, instagramUrl, kindLabels, normalizeContactEmail, normalizeInstagram, normalizePhone, photoUri,
  type BusinessProfile, type BusinessRating, type City, type Kind, type Listing, type Location, type Profile, type ServiceCard } from './model';
import { chooseAvatar, makeAvatar, PhotoField, useBusinessProfilePhotos, useProfilePhotos, useServiceCardPhotos } from './photos';
import { Avatar, Button, Chip, color, Empty, ErrorText, Field, Icon, ListingCard, ServiceTypeTag, styles as ui } from './ui';

export function ProfileManager({ profiles, onChange, startNew, accountEmail, onOpen, onAdvertise, onEditService }: {
  profiles: Profile[]; startNew?: boolean; accountEmail?: string; onChange: (profiles: Profile[]) => void; onOpen: (id: string) => void;
  onAdvertise: (selection: ServiceSelection) => void;
  onEditService: (profileId: string, edit?: ServiceEdit) => void;
}) {
  const [editing, setEditing] = useState<Profile | null | undefined>(startNew ? null : undefined);
  const [deleting, setDeleting] = useState<Profile>();
  const [openGallery, setOpenGallery] = useState<string>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  async function remove(profile: Profile) {
    setBusy(true);
    setError('');
    try {
      await api.deleteProfile(profile.id);
      onChange(profiles.filter(item => item.id !== profile.id));
      setDeleting(undefined);
      setNotice('Cadastro removido.');
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  async function removeService(profile: Profile, index: number | null, service: Pick<ServiceCard, 'kind' | 'name'>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await api.removeBusinessService(profile.id, index, service);
      onChange([saved, ...profiles.filter(item => item.id !== profile.id)]);
      setNotice('Serviço removido.');
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  if (editing !== undefined) return <EditProfile initial={editing ?? undefined} accountEmail={accountEmail} savedProfiles={profiles.filter(profile => profile.id !== editing?.id)} onCancel={() => setEditing(undefined)}
    onSave={profile => {
      onChange([profile, ...profiles.filter(item => item.id !== profile.id)]);
      setEditing(undefined);
      setNotice('Cadastro salvo. Seus dados já podem preencher novos anúncios.');
    }} />;
  return <>
    <Text accessibilityRole="header" style={ui.heading}>Meus cadastros</Text>
    <Text style={ui.body}>Cadastre seu negócio ou perfil profissional para procurar ou oferecer serviços.</Text>
    {notice && <Text accessibilityLiveRegion="polite" style={ui.body}>{notice}</Text>}
    {!deleting && <ErrorText>{error}</ErrorText>}
    {!profiles.length && <Empty title="Você ainda não tem cadastros" body="Adicione o primeiro cadastro para reutilizar seus dados." />}
    {profiles.map(profile => <View key={profile.id} style={ui.empty}>
      <ProfilePreview name={profile.name} instagram={profile.instagram} avatar={profile.avatar} rating={profile.rating} onAvatarPress={() => onOpen(profile.id)} />
      <Text style={ui.small}>{profile.cities.map(cityLabel).join(' / ')}</Text>
      {profile.location?.address && <Text style={ui.small}>{profile.location.address}</Text>}
      {(['opening', 'offer'] as const).map(kind =>
        <ServiceList key={kind} profile={profile} kind={kind} disabled={busy || !!deleting}
          onEdit={(index, original) => onEditService(profile.id, { index, original })}
          onAdvertise={index => onAdvertise({ profileId: profile.id, kind, index })}
          onRemove={(index, service) => void removeService(profile, index, service)} />)}
      <View style={profileStyles.businessActions}><Button variant="secondary" icon="plus" disabled={busy ||
          (profile.serviceCards?.length ?? 0) + (profile.services?.length ?? 0) + (profile.requestedServices?.length ?? 0) >= 20}
          onPress={() => { onEditService(profile.id); }}>Adicionar serviço</Button></View>
      {!!profile.photoCount && <>
        <Button variant="secondary" icon="image-multiple-outline"
          onPress={() => setOpenGallery(openGallery === profile.id ? undefined : profile.id)}>
          {openGallery === profile.id ? 'Ocultar fotos' : 'Ver fotos do serviço'}
        </Button>
        {openGallery === profile.id && <ProfileGallery id={profile.id} count={profile.photoCount} />}
      </>}
      <View style={profileStyles.sectionDivider} />
      <View style={profileStyles.businessActions}>
        {deleting?.id === profile.id ? <>
          <Text style={ui.body}>Remover este cadastro? Seus anúncios já publicados continuarão disponíveis.</Text>
          <ErrorText>{error}</ErrorText>
          <Button variant="danger" busy={busy} onPress={() => void remove(profile)}>Confirmar remoção</Button>
          <Button variant="secondary" disabled={busy} onPress={() => setDeleting(undefined)}>Cancelar</Button>
        </> : <>
          <Button variant="secondary" icon="storefront-outline" disabled={busy} onPress={() => onOpen(profile.id)}>Ver perfil do negócio</Button>
          <Button variant="secondary" icon="pencil-outline" disabled={busy} onPress={() => setEditing(profile)}>Editar cadastro</Button>
          <Button variant="danger" disabled={busy} onPress={() => { setDeleting(profile); setError(''); }}>Remover cadastro</Button>
        </>}
      </View>
    </View>)}
    <Button icon="plus" disabled={busy} onPress={() => { setNotice(''); setEditing(null); }}>Novo cadastro</Button>
  </>;
}

export type ServiceEdit = { index: number | null; original: ServiceCard };

export function ServiceEditor({ profile, edit, onCancel, onSave }: {
  profile: Profile; edit?: ServiceEdit; onCancel: () => void; onSave: (profile: Profile) => void;
}) {
  const [card, setCard] = useState<ServiceCard>(() => ({
    ...(edit?.original ?? { kind: 'offer', name: '', description: '' }),
    city: edit?.original.city ?? profile.cities.find(city => city.id === profile.location?.cityId) ?? profile.cities[0],
  }));
  const media = useServiceCardPhotos(profile.id, edit?.original.mediaId, edit?.original.photoCount);
  const [photoOverride, setPhotoOverride] = useState<string[]>();
  const [photoBusy, setPhotoBusy] = useState(false);
  const photos = photoOverride ?? media.photos;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    if (!photos || photoBusy) return;
    if (!card.name.trim() || !card.category || !card.city)
      return setError(errorMessage(new Error('invalid_service_cards')));
    setError('');
    setSaving(true);
    try {
      const details = { ...card, name: card.name.trim(), description: card.description.trim() };
      onSave(await api.saveBusinessService(profile.id, details, photos, edit?.index ?? null, edit?.original));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setSaving(false);
    }
  }
  return <View style={profileStyles.section}>
    <Text accessibilityRole="header" style={ui.sectionTitle}>{edit ? 'Editar serviço' : 'Novo serviço'}</Text>
    <ServiceFields card={card} onChange={changes => setCard(current => ({ ...current, ...changes }))} />
    {photos ? <PhotoField profile photos={photos} onChange={setPhotoOverride} onWorking={setPhotoBusy} />
      : media.error ? <><ErrorText>{media.error}</ErrorText>
        <Button variant="secondary" onPress={media.retry}>Recarregar fotos</Button></>
      : <ActivityIndicator color={color.green} />}
    <ErrorText>{error}</ErrorText>
    <Button busy={saving} disabled={photoBusy || !photos} onPress={() => void save()}>Salvar serviço</Button>
    <Button variant="secondary" disabled={saving} onPress={onCancel}>Cancelar</Button>
  </View>;
}

function ServiceFields({ card, onChange }: { card: ServiceCard; onChange: (changes: Partial<ServiceCard>) => void }) {
  return <>
      <View style={profileStyles.choices}>
        <Chip label={kindLabels.offer} selected={card.kind === 'offer'} onPress={() => onChange({ kind: 'offer' })} />
        <Chip label={kindLabels.opening} selected={card.kind === 'opening'} onPress={() => onChange({ kind: 'opening' })} />
      </View>
      <Field label={card.kind === 'offer' ? 'Nome do serviço oferecido' : 'Nome do serviço procurado'}
        value={card.name} maxLength={80} onChangeText={name => onChange({ name })} />
      <CategoryFields label="Categoria do serviço" category={card.category} subcategory={card.subcategory ?? undefined}
        onChange={(category, subcategory) => onChange({ category, subcategory })} />
      <LocationField opening cityOnly cities={card.city ? [card.city] : []} location={null} savedProfiles={[]}
        onChange={value => onChange({ city: value[0] })} />
      <Field label={card.kind === 'offer' ? 'O que você oferece? (opcional)' : 'Do que você precisa? (opcional)'}
        value={card.description} multiline maxLength={1500} onChangeText={description => onChange({ description })} />
  </>;
}

function ServiceList({ profile, kind, disabled, onRemove, onAdvertise, onEdit }: {
  profile: Profile; kind: Kind; disabled: boolean;
  onAdvertise: (index: number) => void;
  onEdit: (index: number | null, card: ServiceCard) => void;
  onRemove: (index: number | null, service: Pick<ServiceCard, 'kind' | 'name'>) => void;
}) {
  const cards: { card: ServiceCard; index: number | null }[] = (profile.serviceCards ?? [])
    .flatMap((card, index) => card.kind === kind ? [{ card, index }] : []);
  const legacy = (kind === 'offer' ? profile.services : profile.requestedServices) ?? [];
  cards.push(...legacy.map(name => ({ index: null, card: { kind, name, description: '' } })));
  if (!cards.length) return null;
  return <View style={profileStyles.serviceList}>
    <ServiceTypeTag kind={kind} heading />
    {cards.map(({ card, index }, position) => <View key={index ?? card.name} style={profileStyles.section}>
      <Text style={ui.label}>{card.name}</Text>
      {(card.category || card.city) && <Text style={ui.small}>
        {[card.category && categoryLabel(card.category, card.subcategory), card.city && cityLabel(card.city)].filter(Boolean).join(' · ')}
      </Text>}
      {!!card.description && <Text style={ui.body}>{card.description}</Text>}
      <Button variant="secondary" icon="pencil-outline" disabled={disabled}
        onPress={() => onEdit(index, card)}>Editar serviço</Button>
      <Button variant="secondary" icon="plus-circle-outline" disabled={disabled}
        onPress={() => onAdvertise(position)}>Anunciar serviço</Button>
      <Button variant="danger" icon="trash-can-outline" disabled={disabled}
        onPress={() => onRemove(index, card)}>Remover serviço</Button>
    </View>)}
  </View>;
}

export function BusinessProfilePage({ id, onListing, onCurrentProfile }: { id: string; onListing: (ad: Listing) => void; onCurrentProfile: () => void }) {
  const [result, setResult] = useState<{ profile: BusinessProfile | null; error?: string }>();
  const [attempt, setAttempt] = useState(0);
  const [linkError, setLinkError] = useState('');
  useEffect(() => {
    let active = true;
    api.businessProfile(id).then(profile => { if (active) setResult({ profile }); })
      .catch(error => { if (active) setResult({ profile: null, error: errorMessage(error) }); });
    return () => { active = false; };
  }, [id, attempt]);
  if (!result) return <ActivityIndicator color={color.green} />;
  if (result.error) return <><ErrorText>{result.error}</ErrorText>
    <Button variant="secondary" onPress={() => { setResult(undefined); setAttempt(value => value + 1); }}>Tentar de novo</Button></>;
  const { profile } = result;
  if (!profile) return <Empty title="Perfil indisponível" body="Este perfil de negócio não está disponível." />;
  const instagram = profile.instagram;
  return <>
    <Text accessibilityRole="header" style={ui.heading}>Perfil do negócio</Text>
    <ProfilePreview name={profile.name} instagram={instagram} avatar={profile.avatar} rating={profile.rating} />
    {profile.biography && <Text style={ui.body}>{profile.biography}</Text>}
    <Text style={ui.small}>{profile.cities.map(cityLabel).join(' / ')}</Text>
    {instagram && <Button variant="secondary" social="instagram"
      onPress={() => void Linking.openURL(instagramUrl(instagram)).catch(() => setLinkError('Não foi possível abrir o Instagram.'))}>
      Abrir Instagram
    </Button>}
    <ErrorText>{linkError}</ErrorText>
    {profile.rating && <RatingForm rating={profile.rating} title="Avaliar negócio" onSubmit={stars => api.rateBusiness(profile.id, stars)}
      onRated={rating => setResult({ profile: { ...profile, rating } })} /> }
    {!!profile.photoCount && <ProfileGallery id={profile.id} count={profile.photoCount} visitor />}
    <Text accessibilityRole="header" style={ui.sectionTitle}>Anúncios ativos</Text>
    {profile.listings.length ? profile.listings.map(ad => <ListingCard key={ad.id} ad={ad} onPress={() => onListing(ad)} onProfilePress={onCurrentProfile} />)
      : <Text style={ui.small}>Nenhum anúncio ativo.</Text>}
  </>;
}

function RatingForm({ title, rating, onSubmit, onRated }: {
  title?: string; rating: BusinessRating; onSubmit: (stars: number) => Promise<BusinessRating>;
  onRated: (rating: BusinessRating) => void;
}) {
  const [stars, setStars] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit() {
    if (!stars || busy) return;
    setError('');
    setBusy(true);
    try {
      onRated(await onSubmit(stars));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  if (rating.myRating != null) return <Text style={ui.body} accessibilityLiveRegion="polite">
    Sua avaliação · {rating.myRating} {rating.myRating === 1 ? 'estrela' : 'estrelas'}
  </Text>;
  if (!rating.canRate) return null;
  const controls = <>
    <View accessibilityRole="radiogroup" accessibilityLabel="Sua nota" style={profileStyles.ratingLine}>
      {[1, 2, 3, 4, 5].map(value => <Pressable key={value} accessibilityRole="radio"
        accessibilityLabel={value + (value === 1 ? ' estrela' : ' estrelas')}
        accessibilityState={{ checked: stars === value, disabled: busy }} disabled={busy}
        style={profileStyles.star} onPress={() => setStars(value)}>
        <Icon name={value <= stars ? 'star' : 'star-outline'} tint="#9C621C" size={26} />
      </Pressable>)}
    </View>
    <ErrorText>{error}</ErrorText>
    <Button disabled={!stars} busy={busy} onPress={() => void submit()}>Enviar avaliação</Button>
  </>;
  return title ? <View style={profileStyles.section}>
    <Text accessibilityRole="header" style={ui.sectionTitle}>{title}</Text>
    {controls}
  </View> : controls;
}

function ProfilePreview({ name, instagram, avatar, rating, onNameChange, onAvatarPress }: {
  name: string; instagram?: string | null; avatar?: string | null; rating?: BusinessRating; onNameChange?: (name: string) => void; onAvatarPress?: () => void;
}) {
  return <View style={profileStyles.preview}>
    <View style={profileStyles.ring}><Avatar photo={avatar} name={name || undefined} size={64} onPress={onAvatarPress} /></View>
    <View style={profileStyles.names}>
      {onNameChange ? <Field label="Nome do negócio ou profissional" value={name} onChangeText={onNameChange}
        placeholder="Seu perfil profissional" maxLength={80} /> : <Text style={ui.sectionTitle}>{name}</Text>}
      {instagram && <Text style={ui.body}>@{instagram}</Text>}
      <RatingSummary rating={rating} />
    </View>
  </View>;
}

function RatingSummary({ rating }: { rating?: BusinessRating }) {
  return (
    <View style={profileStyles.ratingLine}>
      <View style={profileStyles.ratingStars}>
        {[0, 1, 2, 3, 4].map(index => {
          const fill = Math.max(0, Math.min(1, (rating?.average ?? 0) - index));
          return <View key={index} style={profileStyles.ratingStar}>
            <Icon name={fill === 1 ? 'star' : 'star-outline'} tint="#9C621C" size={18} />
            {fill > 0 && fill < 1 && <View style={[profileStyles.ratingStarFill, { width: 18 * fill }]}>
              <View style={profileStyles.ratingStar}><Icon name="star" tint="#9C621C" size={18} /></View>
            </View>}
          </View>;
        })}
      </View>
      <Text style={ui.small}>{rating?.count && rating.average != null
        ? rating.average.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
          + ' · ' + rating.count + (rating.count === 1 ? ' avaliação' : ' avaliações')
        : 'Sem avaliações'}</Text>
    </View>
  );
}

export function ServiceRatingPanel({ listingId }: { listingId: string }) {
  const [rating, setRating] = useState<BusinessRating | null>(null);
  useEffect(() => {
    let active = true;
    api.serviceRating(listingId).then(value => { if (active) setRating(value); }).catch(() => {});
    return () => { active = false; };
  }, [listingId]);

  if (!rating) return null;
  return <View style={profileStyles.section}>
    <Text accessibilityRole="header" style={ui.sectionTitle}>Avaliações do serviço</Text>
    <RatingSummary rating={rating} />
    <RatingForm rating={rating} onSubmit={stars => api.rateService(listingId, stars)} onRated={setRating} />
  </View>;
}

function ProfileGallery({ id, count, visitor = false }: { id: string; count: number; visitor?: boolean }) {
  const own = useProfilePhotos(id, visitor ? 0 : count);
  const shared = useBusinessProfilePhotos(id, visitor ? count : 0);
  const { photos, error, retry } = visitor ? shared : own;
  if (error) return <><ErrorText>{error}</ErrorText><Button variant="secondary" onPress={retry}>Recarregar fotos</Button></>;
  if (!photos) return <ActivityIndicator color={color.green} />;
  return <View style={profileStyles.grid}>
    {photos.map((photo, index) => <Image key={index} accessibilityLabel={'Foto do serviço ' + (index + 1)}
      source={{ uri: photoUri(photo) }} resizeMode="cover" style={profileStyles.tile} />)}
  </View>;
}

type ProfileFormProps = { initial?: Profile; accountEmail?: string; savedProfiles: Profile[]; onSave: (profile: Profile) => void; onCancel: () => void };

function EditProfile(props: ProfileFormProps) {
  const { photos, error, retry } = useProfilePhotos(props.initial?.id ?? '', props.initial?.photoCount ?? 0);
  if (error) return <><ErrorText>{error}</ErrorText><Button onPress={retry}>Recarregar fotos</Button>
    <Button variant="secondary" onPress={props.onCancel}>Voltar</Button></>;
  if (!photos) return <ActivityIndicator color={color.green} />;
  return <ProfileForm {...props} initialPhotos={photos} />;
}

function ProfileForm({ initial, accountEmail, initialPhotos, savedProfiles, onSave, onCancel }: ProfileFormProps & { initialPhotos: string[] }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [phone, setPhone] = useState(initial?.phone ?? '');
  const [email, setEmail] = useState(initial ? initial.contactEmail ?? '' : accountEmail ?? '');
  const [instagram, setInstagram] = useState(initial?.instagram ?? '');
  const [cities, setCities] = useState<City[]>(initial?.cities ?? []);
  const [location, setLocation] = useState<Location | null>(initial?.location ?? null);
  const [photos, setPhotos] = useState(initialPhotos);
  const [biography, setBiography] = useState(initial?.biography ?? '');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importNotice, setImportNotice] = useState('');
  const [importError, setImportError] = useState('');
  const [manualAvatar, setManualAvatar] = useState(initial?.avatarSource === 'upload' ? initial.avatar ?? undefined : undefined);
  const [imported, setImported] = useState(() => initial?.avatarSource === 'instagram' && initial.avatar && initial.instagram
    ? { handle: initial.instagram.toLowerCase(), avatar: initial.avatar } : undefined);
  const handle = normalizeInstagram(instagram);
  const importedAvatar = imported?.handle === handle?.toLowerCase() ? imported?.avatar : undefined;
  const selectedAvatar = manualAvatar ?? importedAvatar;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function save() {
    setError('');
    const normalized = normalizePhone(phone);
    const serviceCards = initial?.serviceCards ?? [];
    if (name.trim().length < 2) return setError('Informe o nome do cadastro.');
    if (!cities.length) return setError('Selecione e confirme uma cidade.');
    const contactEmail = email.trim() ? normalizeContactEmail(email) : null;
    if (email.trim() && !contactEmail) return setError(errorMessage(new Error('invalid_contact_email')));
    if (!normalized) return setError('Informe um número brasileiro com DDD.');
    if (instagram.trim() && !handle) return setError('Informe um @usuário ou link de perfil válido do Instagram.');
    if (!handle && photos.length === 0 && !selectedAvatar) return setError(errorMessage(new Error('profile_media_required')));
    setBusy(true);
    try {
      const avatar = selectedAvatar ?? (photos[0] ? await makeAvatar(photoUri(photos[0])) : null);
      onSave(await api.saveProfile({ id: initial?.id, kind: 'offer', name: name.trim(), phone: normalized,
        instagram: handle, contactEmail, category: initial?.category ?? null, subcategory: initial?.subcategory ?? null, cities,
        location: cities.some(city => city.id === location?.cityId) ? location : null, photos, avatar, serviceCards, serviceIntent: initial?.serviceIntent ?? null,
        services: initial?.services, requestedServices: initial?.requestedServices, biography: biography.trim() || null,
        avatarSource: manualAvatar ? 'upload' : importedAvatar ? 'instagram' : avatar ? 'photo' : null }));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function uploadAvatar() {
    setImportError('');
    setImportNotice('');
    setImportBusy(true);
    try {
      const photo = await chooseAvatar();
      if (photo) { setManualAvatar(photo); setImported(undefined); }
    } catch {
      setImportError(errorMessage(new Error('invalid_avatar')));
    } finally {
      setImportBusy(false);
    }
  }

  async function importProfile() {
    if (!handle) return setImportError('Informe o @usuário do Instagram para importar o perfil.');
    setImportError('');
    setImportNotice('');
    setImportBusy(true);
    try {
      const profile = await api.importInstagramProfile(handle);
      if (profile.name) setName(profile.name);
      if (profile.biography) setBiography(profile.biography);
      if (profile.image) {
        setImported({ handle: handle.toLowerCase(), avatar: await makeAvatar(profile.image) });
        setManualAvatar(undefined);
      }
      setImportNotice(profile.image ? 'Perfil do Instagram importado.' : 'Dados importados. Você pode enviar uma foto de perfil.');

    } catch (failure) {
      setImportError(errorMessage(failure));
    } finally {
      setImportBusy(false);
    }
  }

  return <>
    <Text accessibilityRole="header" style={ui.heading}>{initial ? 'Editar cadastro' : 'Novo cadastro'}</Text>
    <View style={profileStyles.section}>
      <Text accessibilityRole="header" style={ui.sectionTitle}>Foto de perfil</Text>
      <ProfilePreview name={name} onNameChange={setName} instagram={handle} avatar={selectedAvatar ?? photos[0]} rating={initial?.rating} />
      <Text style={ui.small}>Para salvar o cadastro, adicione uma foto ou informe seu Instagram.</Text>
      <Field social="instagram" label="Instagram" value={instagram} onChangeText={value => { setInstagram(value); setImportError(''); setImportNotice(''); }} editable={!importBusy}
        autoCapitalize="none" autoCorrect={false} maxLength={180} placeholder="@seuperfil ou link do perfil" />
      <Button variant="secondary" icon="image-plus" busy={importBusy} disabled={busy} onPress={() => void uploadAvatar()}>
        Enviar foto de perfil
      </Button>
      <Button variant="secondary" social="instagram" disabled={!handle || busy || importBusy} onPress={() => void importProfile()}>
        Importar perfil do Instagram
      </Button>
      {importNotice && <Text accessibilityLiveRegion="polite" style={ui.small}>{importNotice}</Text>}
      {selectedAvatar && <Button variant="secondary" disabled={busy || importBusy}
        onPress={() => { setManualAvatar(undefined); setImported(undefined); }}>Remover foto de perfil</Button>}
      <ErrorText>{importError}</ErrorText>
    </View>
    <Field label="Biografia (opcional)" value={biography} onChangeText={setBiography} multiline maxLength={1000} />
    <Field social="whatsapp" label="WhatsApp com DDD" value={phone} onChangeText={setPhone} keyboardType="phone-pad" maxLength={24} />
    <Field label="E-mail comercial (opcional)" value={email} onChangeText={setEmail} keyboardType="email-address"
      autoCapitalize="none" autoCorrect={false} autoComplete="email" maxLength={254}
      hint="Visível nos anúncios para quem tiver uma conta verificada." />
    {!initial?.serviceCards?.length && <LocationField opening={false} cities={cities} location={location} savedProfiles={savedProfiles}
      onChange={(value, place) => { setCities(value); setLocation(place); }} />}
    <View style={profileStyles.section}>
      <PhotoField profile photos={photos} onChange={setPhotos} onWorking={setPhotoBusy} />
    </View>
    <ErrorText>{error}</ErrorText>
    <Button busy={busy} disabled={photoBusy || importBusy} onPress={() => void save()}>Salvar cadastro</Button>
    <Button variant="secondary" disabled={busy} onPress={onCancel}>Cancelar</Button>
  </>;
}



const profileStyles = StyleSheet.create({
  section: { gap: 11, padding: 14, backgroundColor: color.white, borderColor: color.border, borderWidth: 1, borderRadius: 16 },
  sectionDivider: { alignSelf: 'stretch', borderTopWidth: 1, borderColor: color.border, marginVertical: 8 },
  businessActions: { width: '100%', maxWidth: 320, gap: 8 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  ratingLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 },
  ratingStars: { flexDirection: 'row', flexShrink: 0 },
  ratingStar: { width: 18, height: 20 },
  ratingStarFill: { position: 'absolute', left: 0, top: 0, bottom: 0, overflow: 'hidden' },
  star: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  serviceList: { gap: 4, width: '100%', paddingVertical: 6 },
  preview: { width: '100%', flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14,
    backgroundColor: color.white, borderColor: color.border, borderWidth: 1, borderRadius: 16 },
  ring: { borderColor: color.orange, borderWidth: 2, padding: 3, borderRadius: 40 },
  names: { flex: 1, gap: 3 },
  grid: { width: '100%', flexDirection: 'row', gap: 4 },
  tile: { width: '31%', aspectRatio: 1, backgroundColor: color.light, borderRadius: 8 },
});

