import { t } from './circuito-language';
import { type ReactNode } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from './circuito-api';
import { addCalendarMonths } from './calendar';
import { CardList, dateAndTime, NetworkState, RatingSummary, today, usePagedResource, useResource } from './circuito-ui';
import { Avatar, Button, color, ErrorText, Icon, styles as ui, type IconName } from './ui';

export type DashboardSection = 'profiles' | 'events';

export function RoleDashboard({ vendor, section, select, profiles, events }: {
  vendor: boolean; section: DashboardSection; select: (section: DashboardSection) => void;
  profiles: ReactNode; events: ReactNode;
}) {
  const menu: { label: string; icon: IconName; selected: boolean; onPress: () => void }[] = [
    {
      label: vendor ? t('Meus negócios') : t('Minhas feiras'), icon: 'storefront-outline',
      selected: section === 'profiles', onPress: () => select('profiles'),
    },
    {
      label: vendor ? t('Próximas participações') : t('Próximos eventos'), icon: 'calendar-blank-outline',
      selected: section === 'events', onPress: () => select('events'),
    },
  ];
  return <>
    <View style={styles.surface}>
      <View style={styles.greeting}>
        <View style={styles.rowContent}>
          <Text accessibilityRole="header" style={ui.sectionTitle}>{t('Olá 👋')}</Text>
          <Text style={ui.small}>{vendor ? t('Acompanhe seus negócios e próximas participações.') :
            t('Acompanhe suas feiras e próximas datas.')}</Text>
        </View>
        <Image source={require('../assets/comabem-artwork.png')} accessible={false} resizeMode="contain" style={styles.logo} />
      </View>
      <View accessibilityRole="tablist" accessibilityLabel={t('Seções do meu painel')} style={styles.menu}>
        {menu.map(item => <Pressable key={item.label} accessibilityRole="tab" aria-selected={item.selected}
          onPress={item.onPress} style={({ pressed }) => [styles.menuItem, item.selected && styles.menuItemSelected, pressed && ui.pressed]}>
          <Icon name={item.icon} size={22} tint={item.selected ? color.green : color.muted} />
          <Text style={[styles.menuLabel, item.selected && styles.menuLabelSelected]}>{item.label}</Text>
        </Pressable>)}
      </View>
    </View>
    {section === 'profiles' ? profiles : events}
  </>;
}

const previewCount = 3;

async function loadUpcomingMarkets(offset: number, signal: AbortSignal) {
  const limit = offset === 0 ? previewCount : 10;
  const page = await api.organizerEvents(offset, limit, signal);
  if (page) return page;
  const { markets } = await api.mine(signal);
  const details = await Promise.all(markets.map(async market => ({ market, details: await api.marketManagement(market.id, signal) })));
  const all = details.flatMap(({ market, details }) => {
    if (!details?.owned) return [];
    const through = details.dates_through ?? addCalendarMonths(today(market.city), 3);
    return (details.dates ?? []).filter(date => !date.canceled && !date.ended && date.day <= through).map(date => ({ market, date }));
  })
    .sort((a, b) => a.date.day.localeCompare(b.date.day) || a.date.starts.localeCompare(b.date.starts));
  return { items: all.slice(offset, offset + limit), more: all.length > offset + limit };
}

export function OrganizerUpcoming({ revision, open }: { revision: number; open: (marketId: string, dateId: string) => void }) {
  const result = usePagedResource(loadUpcomingMarkets, revision);

  return <>
    <NetworkState {...result} retry={result.reload} />
    {result.items?.length === 0 && <Text style={ui.body}>{t('Nenhuma data agendada para suas feiras.')}</Text>}
    <CardList>
      {result.items?.map(({ market, date }) =>
        <EventRow key={date.id} title={market.name} detail={dateAndTime(date.day, date.starts, date.ends)}
          cover={market.cover} onPress={() => open(market.id, date.id)}>
          <RatingSummary value={market.rating} />
        </EventRow>)}
    </CardList>
    {result.more && <Button variant="secondary" busy={result.moreBusy} onPress={result.loadMore}>
      {t('Ver mais eventos')}
    </Button>}
    <ErrorText>{result.moreError}</ErrorText>
  </>;
}

function loadUpcomingBookings(signal: AbortSignal) { return api.vendorAgenda('roster', 0, previewCount, signal); }

export function VendorUpcoming({ revision, open, agenda }: {
  revision: number; open: (marketId: string, openingId: string, day: string) => void; agenda: () => void;
}) {
  const result = useResource(loadUpcomingBookings, revision);
  const events = result.value?.items;

  return <>
    <NetworkState {...result} retry={result.reload} />
    {events?.length === 0 && <Text style={ui.body}>{t('Nenhuma participação confirmada.')}</Text>}
    <CardList>
      {events?.map(event =>
        <EventRow key={event.id} title={event.market} detail={event.vendor + ' · ' + dateAndTime(event.day, event.starts, event.ends)}
          onPress={() => open(event.market_id, event.series_id, event.day)} />)}
    </CardList>
    {result.value?.more &&
      <Button variant="secondary" icon="calendar-month-outline" onPress={agenda}>{t('Ver agenda completa')}</Button>}
  </>;
}

function EventRow({ title, detail, cover, children, onPress }: {
  title: string; detail: string; cover?: string | null; children?: ReactNode; onPress: () => void;
}) {
  return <Pressable accessibilityRole="button" onPress={onPress}
    style={({ pressed }) => [styles.surface, styles.row, pressed && ui.pressed]}>
    {cover ? <Avatar name={title} photo={cover} size={40} /> : <View style={styles.dateIcon}>
      <Icon name="calendar-blank-outline" size={20} />
    </View>}
    <View style={styles.rowContent}>
      <Text style={styles.eventTitle}>{title}</Text>
      <Text style={ui.small}>{detail}</Text>
      {children}
    </View>
    <Icon name="chevron-right" size={18} tint={color.muted} />
  </Pressable>;
}

const styles = StyleSheet.create({
  surface: { backgroundColor: color.white, borderRadius: 16, borderWidth: 1, borderColor: color.border },
  greeting: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, gap: 12 },
  logo: { width: 60, height: 68, flexShrink: 0 },
  menu: { flexDirection: 'row', gap: 6, padding: 4, backgroundColor: color.surfaceStrong,
    borderBottomLeftRadius: 16, borderBottomRightRadius: 16 },
  menuItem: { flex: 1, minWidth: 0, minHeight: 70, paddingHorizontal: 3, paddingVertical: 8, gap: 5,
    alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: 'transparent' },
  menuItemSelected: { backgroundColor: color.white, borderColor: color.border },
  menuLabel: { color: color.ink, fontSize: 13, lineHeight: 17, fontWeight: '600', textAlign: 'center' },
  menuLabelSelected: { color: color.green, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, gap: 10 },
  rowContent: { flex: 1, minWidth: 0, gap: 3 },
  eventTitle: { color: color.ink, fontSize: 16, lineHeight: 21, fontWeight: '800' },
  dateIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: color.light, alignItems: 'center', justifyContent: 'center' },
});
