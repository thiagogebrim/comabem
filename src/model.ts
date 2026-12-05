import { t } from './circuito-language';

export const categories = {
  burger: { label: 'Hambúrguer', icon: 'hamburger', ink: '#93442C', tint: '#F8E1D6' },
  hotdog: { label: 'Cachorro-quente', icon: 'food-hot-dog', ink: '#93442C', tint: '#F8E1D6' },
  food: { label: 'Comida e bebida', icon: 'silverware-fork-knife', ink: '#8B5423', tint: '#F8E8D0' },
  retail: { label: 'Comércio', icon: 'storefront-outline', ink: '#42664D', tint: '#E2EDE1' },
  music: { label: 'Música ao vivo', icon: 'music-note', ink: '#56417C', tint: '#EAE2F7' },
  entertainment: { label: 'Eventos e entretenimento', icon: 'party-popper', ink: '#8A475D', tint: '#F7E4ED' },
  comedy: { label: 'Stand-up', icon: 'microphone-outline', ink: '#56417C', tint: '#EAE2F7' },
  home: { label: 'Casa e manutenção', icon: 'wrench-outline', ink: '#456756', tint: '#E2EDE1' },
  technology: { label: 'Tecnologia', icon: 'laptop', ink: '#355C78', tint: '#E1EDF5' },
  professional: { label: 'Serviços profissionais', icon: 'briefcase-outline', ink: '#355C78', tint: '#E1EDF5' },
  beauty: { label: 'Beleza e bem-estar', icon: 'content-cut', ink: '#8A475D', tint: '#F7E4ED' },
  other: { label: 'Outros', icon: 'shape-outline', ink: '#42664D', tint: '#E2EDE1' },
} as const;

export type Category = keyof typeof categories;
export const standardCategories = ['food', 'home', 'technology', 'professional', 'beauty', 'entertainment', 'retail', 'other'] as const;
export type StandardCategory = typeof standardCategories[number];
export const subcategories: Record<StandardCategory, Record<string, string>> = {
  food: {
    burger: 'Hambúrguer', hotdog: 'Cachorro-quente', pizza: 'Pizza', barbecue: 'Churrasco',
    snacks: 'Salgados e petiscos', sweets: 'Doces e sobremesas', drinks: 'Bebidas', meals: 'Refeições',
    coffee: 'Café', other_food: 'Outras comidas e bebidas',
  },
  retail: { crafts: 'Artesanato', fashion: 'Roupas e acessórios', decor: 'Decoração', beauty: 'Beleza', other_retail: 'Outros serviços de comércio' },
  entertainment: {
    music: 'Música ao vivo', comedy: 'Stand-up', dj: 'DJ', children: 'Recreação infantil',
    circus: 'Circo e mágica', dance: 'Dança', theater: 'Teatro', other_entertainment: 'Outras atrações',
  },
  home: { cleaning: 'Limpeza', electrical: 'Elétrica', plumbing: 'Hidráulica', painting: 'Pintura', repairs: 'Reparos', gardening: 'Jardinagem' },
  technology: { it_support: 'Suporte de informática', web_design: 'Criação de sites', software: 'Desenvolvimento de software', device_repair: 'Conserto de eletrônicos' },
  professional: { consulting: 'Consultoria', accounting: 'Contabilidade', translation: 'Tradução', design: 'Design', photography: 'Fotografia', transport: 'Transporte' },
  beauty: { hair: 'Cabelo', nails: 'Unhas', makeup: 'Maquiagem', wellness: 'Bem-estar' },
  other: { services: 'Serviços para eventos', other_service: 'Outros serviços' },
};

export function standardCategory(category: Category): StandardCategory {
  if (category === 'burger' || category === 'hotdog') return 'food';
  if (category === 'music' || category === 'comedy') return 'entertainment';
  return category;
}
export function subcategoryOf(category: Category, subcategory?: string | null) {
  return subcategory ?? (standardCategory(category) !== category ? category : undefined);
}
export function categoryLabel(category: Category, subcategory?: string | null) {
  const detail = subcategoryOf(category, subcategory);
  return detail ? subcategories[standardCategory(category)][detail] ?? categories[category].label : categories[category].label;
}
export type Kind = 'opening' | 'offer';
export const kindLabels: Record<Kind, string> = {
  opening: 'Solicitação de serviço',
  offer: 'Oferecimento de serviços',
};
export type PriceRate = 'daily' | 'hourly';
export type ServiceIntent = 'seek' | 'offer' | 'both';
export const serviceIntents = [
  { key: 'seek', label: 'Procuro serviços' },
  { key: 'offer', label: 'Ofereço serviços' },
  { key: 'both', label: 'Procuro e ofereço' },
] as const;
export const priceRates = [
  { key: null, label: 'Sem periodicidade' },
  { key: 'daily', label: 'Por dia' },
  { key: 'hourly', label: 'Por hora' },
] as const;
export type ListingStatus = 'published' | 'review' | 'hidden' | 'closed' | 'expired' | 'scheduled';
export type Country = 'BR' | 'US';
export type City = { id: number; name: string; state: string; country?: Country };
export const bostonCity: City = { id: 102507000, name: 'Boston', state: 'MA', country: 'US' };
export const cityCountry = (city?: City | null): Country => city?.country ?? (city?.id === bostonCity.id ? 'US' : 'BR');
export type Point = { lat: number; lng: number };
export type Location = { cityId: number; address: string; point: Point | null };
export type AvatarSource = 'photo' | 'upload' | 'instagram';
export type ServiceCard = {
  kind: Kind; name: string; description: string; category?: StandardCategory; subcategory?: string | null; city?: City;
  serviceId?: string; mediaId?: string; photoCount?: number;
};
export type BusinessRating = { average: number | null; count: number; myRating: number | null; canRate: boolean };
export type Profile = {
  id: string; kind: Kind; name: string; phone: string; instagram: string | null;
  category: Category | null; subcategory?: string | null; cities: City[];
  services?: string[];
  serviceCards?: ServiceCard[];
  rating?: BusinessRating;
  requestedServices?: string[];
  serviceIntent?: ServiceIntent | null;
  biography?: string | null;
  contactEmail?: string | null;
  location: Location | null; photoCount?: number; avatar?: string | null; avatarSource?: AvatarSource | null;
};
export type BusinessProfile = Pick<Profile, 'id' | 'name' | 'instagram' | 'contactEmail' | 'cities' |
  'avatar' | 'photoCount' | 'rating' | 'services' | 'serviceCards' | 'requestedServices' | 'biography'> & { listings: Listing[] };
export function defaultFeedKind(profiles?: Profile[]): Kind {
  const business = profiles?.find(profile => profile.serviceIntent || profile.requestedServices?.length || profile.services?.length);
  if (business?.serviceIntent === 'seek') return 'offer';
  if (business?.serviceIntent === 'offer') return 'opening';
  return business?.requestedServices?.length && !business.services?.length ? 'offer' : 'opening';
}
export function profileAdDefaults(profile: Profile | undefined) {
  const category = profile?.category;
  return {
    category: category ? standardCategory(category) : undefined,
    subcategory: category ? subcategoryOf(category, profile?.subcategory) : undefined,
    instagram: profile?.instagram || undefined,
    phone: profile?.phone ?? '',
  };
}
export type Account = { id: string; email: string };
export type Listing = {
  id: string;
  kind: Kind;
  category: Category;
  title: string;
  name: string;
  description: string;
  startDate: string | null;
  endDate: string | null;
  activeFrom?: string;
  activeUntil?: string;
  scheduleZone?: string;
  defaultDuration?: boolean;
  cities: City[];
  status: ListingStatus;
  createdAt: string;
  isOwner: boolean;
  restricted?: boolean;
  phone?: string;
  businessId?: string | null;
  instagram?: string | null;
  contactEmail?: string | null;
  subcategory?: string | null;
  location?: Location | null;
  photoCount?: number;
  avatar?: string | null;
  priceCents?: number | null;
  priceRate?: PriceRate | null;
};
export type SaveListing = Pick<Listing,
  'kind' | 'category' | 'title' | 'description' | 'startDate' | 'endDate' | 'cities'> & {
  id?: string;
  businessId: string;
  serviceId?: string;
  phone: string;
  acceptRules: boolean;
  instagram: string | null;
  subcategory: string | null;
  location: Location | null;
  photos: string[];
  priceCents: number | null;
  priceRate: PriceRate | null;
};
export type Filters = { category?: StandardCategory; subcategory?: string; states?: string[]; cities?: City[]; radiusKm?: number };
export const defaultNearbyRadius = 50;
export const nearbyRadii = [0, 25, 50, 100, 200] as const;
export type Cursor = Pick<Listing, 'createdAt' | 'id'>;
export type ReportTarget = 'listing' | 'account';
export type ReportReason = 'spam' | 'offensive' | 'fraud' | 'other';

export const pageSize = 20;
export const stateCodes = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA',
  'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
];

export const statusLabels: Record<ListingStatus, string> = {
  published: 'Ativo', scheduled: 'Programado', review: 'Em análise', hidden: 'Ocultado', closed: 'Encerrado', expired: 'Inativo',
};

export function normalizePhone(input: string) {
  const digits = input.replace(/\D/g, '');
  const phone = digits.length === 10 || digits.length === 11 ? '55' + digits : digits;
  return /^55[1-9][0-9]([2-5][0-9]{7}|9[0-9]{8})$/.test(phone) ? phone : null;
}

export function displayBrazilianPhone(value: string) {
  const phone = normalizePhone(value);
  return phone ? '(' + phone.slice(2, 4) + ') ' + phone.slice(4, -4) + '-' + phone.slice(-4) : value;
}

export function normalizeCircuitoPhone(input: string, country: Country = 'BR') {
  const digits = input.replace(/\D/g, '');
  const northAmerican = country === 'US' && digits.length === 10 ? '1' + digits : digits;
  if (/^1[2-9][0-9]{2}[2-9][0-9]{6}$/.test(northAmerican)) return northAmerican;
  return country === 'US' && !/^55[0-9]{10,11}$/.test(digits) ? null : normalizePhone(input);
}

export function displayCircuitoPhone(value: string, country: Country = 'BR') {
  const phone = normalizeCircuitoPhone(value, country);
  return phone?.startsWith('1')
    ? '+1 (' + phone.slice(1, 4) + ') ' + phone.slice(4, 7) + '-' + phone.slice(7)
    : displayBrazilianPhone(value);
}

export function validPoint(point: Point) {
  return Number.isFinite(point.lat) && Number.isFinite(point.lng) &&
    point.lat >= -35 && point.lat <= 6 && point.lng >= -75 && point.lng <= -28;
}

export function normalizeContactEmail(input: string) {
  const email = input.trim().toLowerCase();
  return email.length <= 254 && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) ? email : null;
}

export function normalizeInstagram(input: string) {
  const handle = input.trim().replace(/^https?:\/\/(?:www\.)?instagram\.com\//i, '')
    .split(/[?#]/, 1)[0].replace(/\/$/, '').replace(/^@/, '');
  return /^[A-Za-z0-9._]{1,30}$/.test(handle) ? handle : null;
}

export function instagramUrl(handle: string) { return 'https://www.instagram.com/' + encodeURIComponent(handle) + '/'; }
export function mapsUrl(location: Location, cities: City[]) {
  if (location.point) {
    return 'https://www.google.com/maps/search/?api=1&query=' +
      encodeURIComponent(location.point.lat + ',' + location.point.lng);
  }
  const city = cities.find(item => item.id === location.cityId);
  const query = [location.address, city?.name, city?.state, 'Brasil'].filter(Boolean).join(', ');
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
}

export function validAddress(address: string) {
  const withoutPostalCode = address.replace(/\b\d{5}-?\d{3}\b/g, '');
  return address.length <= 160 && !/(https?:\/\/|www\.|wa\.me\/|\S+@\S+\.\S+|\d([\s().+-]*\d){9,})/i.test(withoutPostalCode);
}
export function photoUri(photo: string) { return 'data:image/jpeg;base64,' + photo; }

export function parsePrice(input: string): number | null {
  const value = input.trim().replace(/^R\$\s*/i, '');
  const match = /^(\d{1,7}|\d{1,3}(?:\.\d{3}){1,2})(?:,([0-9]{1,2}))?$/.exec(value) ??
    /^(\d{1,7})\.([0-9]{1,2})$/.exec(value);
  if (!match) return null;
  const cents = Number(match[1].replace(/\./g, '')) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return cents <= 999999999 ? cents : null;
}

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export function formatPrice(cents: number, rate?: PriceRate | null) {
  const label = priceRates.find(item => item.key === rate && item.key !== null)?.label;
  return brl.format(cents / 100) + (label ? ' ' + label.toLocaleLowerCase('pt-BR') : '');
}
export function priceLabel(kind: Kind) { return kind === 'opening' ? 'Orçamento' : 'Preço'; }

export function displayDate(iso: string | null) {
  return iso ? iso.split('-').reverse().join('/') : '';
}

export function dateLabel(ad: Listing) {
  if (!ad.startDate) return '';
  if (ad.startDate === ad.endDate) return displayDate(ad.startDate);
  return displayDate(ad.startDate) + ' a ' + displayDate(ad.endDate);
}

export function cityLabel(city: City) {
  return city.name + ' · ' + city.state + (cityCountry(city) === 'US' ? ' · ' + t('EUA') : '');
}

export function listingTitle(ad: Listing) {
  return ad.restricted || !ad.title ? categoryLabel(ad.category, ad.subcategory) : ad.title;
}

export function normalizeSearch(input: string) {
  return input.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').trim();
}

export function whatsappUrl(phone: string, title: string) {
  return 'https://wa.me/' + phone + '?text=' +
    encodeURIComponent('Olá! Vi seu anúncio “' + title + '” no Eventos e gostaria de saber mais.');
}

export function errorMessage(error: unknown) {
  const message = error && typeof error === 'object' && 'message' in error ? String(error.message) : '';
  const known: Record<string, string> = {
    listing_unavailable: 'Este anúncio não está disponível.',
    authentication_required: 'Entre novamente na sua conta para confirmar a exclusão.',
    deletion_failed: 'Não foi possível excluir a conta. Tente novamente em alguns instantes.',
    origin_not_allowed: 'A exclusão de conta ainda não está configurada para este endereço. Use o link de exclusão da conta, se disponível.',
    configuration_required: 'O serviço de exclusão da conta precisa ser configurado.',
    account_unavailable: 'Esta conta não pode realizar esta ação.',
    instagram_import_unconfigured: 'A importação do Instagram precisa ser configurada com a Meta. Você pode informar o nome e enviar uma foto de perfil.',
    instagram_profile_unavailable: 'Não foi possível importar o perfil. Confira o usuário e se a conta é profissional.',
    instagram_photo_unavailable: 'Não foi possível importar o perfil. Confira o usuário e se a conta é profissional.',
    instagram_import_limit: 'Aguarde um pouco antes de tentar importar outro perfil.',
    invalid_avatar: 'Não foi possível usar essa foto de perfil. Escolha outra imagem.',
    invalid_price_rate: 'Informe um valor para usar uma periodicidade.',
    invalid_service_intent: 'Selecione como você usa o Eventos.',
    invalid_biography: 'A biografia pode ter até 1.000 caracteres.',
    invalid_rating: 'Escolha de 1 a 5 estrelas.',
    own_rating: 'A avaliação está disponível para outros negócios.',
    rating_exists: 'Você já enviou esta avaliação.',
    invalid_price: 'Informe um valor válido em reais.',
    profile_media_required: 'Adicione pelo menos uma foto ou informe um perfil do Instagram.',
    business_required: 'Cadastre e selecione seu negócio ou perfil profissional para anunciar.',
    invalid_address: 'Informe um endereço público sem telefone, e-mail ou link.',
    invalid_subcategory: 'Selecione uma subcategoria da categoria escolhida.',
    service_unavailable: 'Este serviço já foi alterado ou removido. Reabra Meus cadastros e tente novamente.',
    service_card_limit: 'Você atingiu o limite de 20 serviços neste cadastro.',
    invalid_service_cards: 'Confira o nome, a categoria e a cidade de cada serviço.',
    invalid_services: 'Informe até 10 serviços, com até 80 caracteres por linha.',
    duplicate_services: 'Cada serviço deve aparecer apenas uma vez.',
    invalid_profile: 'Confira o nome e o local do cadastro.',
    profile_unavailable: 'Este cadastro não está disponível.',
    profile_limit: 'Você atingiu o limite de 20 cadastros.',
    invalid_contact_email: 'Informe um e-mail comercial válido.',
    invalid_instagram: 'Informe um @usuário ou link de perfil válido do Instagram.',
    invalid_point: 'Escolha um ponto no mapa dentro do Brasil.',
    invalid_photos: 'Escolha até três fotos válidas.',
    invalid_phone: 'Informe um número brasileiro com DDD.',
    invalid_cities: 'Confira as cidades selecionadas.',
    start_date_required: 'Escolha a data inicial do anúncio.',
    listing_duration: 'O anúncio pode ficar ativo por até 7 dias consecutivos.',
    listing_start_locked: 'A data inicial fica fixa após o início do anúncio.',
    invalid_dates: 'Confira as datas do anúncio. A data de início deve ser hoje ou posterior.',
    invalid_text: 'Confira o tamanho dos campos do anúncio.',
    rules_required: 'Aceite as regras para publicar.',
    public_contact: 'Retire links, e-mails e telefones dos campos públicos. Use o campo WhatsApp.',
    posting_limit: 'Você atingiu o limite de publicações de hoje. Tente novamente amanhã.',
    contact_limit: 'Você atingiu o limite de contatos nesta hora. Tente mais tarde.',
    validation_failed: 'Confira o e-mail informado.',
    otp_expired: 'Código inválido ou expirado. Solicite um novo código e tente novamente.',
    over_email_send_rate_limit: 'Aguarde um minuto antes de solicitar outro código.',
  };
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  return known[message] ?? known[code] ?? 'Não foi possível concluir. Verifique sua conexão e tente novamente.';
}

