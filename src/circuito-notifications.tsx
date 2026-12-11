import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { api, errorMessage, type AppNotification, type OrganizerBookingRemoval, type PushAlertKind, type PushAlertRole } from './circuito-api';
import { displayDate, locale, t, type Language } from './circuito-language';
import { notificationPushAvailable, readPushAlerts, savePushAlerts } from './rating-push';
import { CardList, NetworkState, Panel, useResource, type RenderPage } from './circuito-ui';
import { Button, color, Empty, ErrorText, Icon, styles as ui, type IconName } from './ui';

const pageSize = 25;
const refreshInterval = 30_000;

export function useNotificationCount(scope: string | undefined, revision: number) {
  const [result, setResult] = useState<{ scope: string; count: number }>();
  const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => setAttempt(value => value + 1), []);

  useEffect(() => {
    if (!scope) return;
    let active: AbortController | undefined;
    function check() {
      const foreground = Platform.OS === 'web' ? document.visibilityState === 'visible' : AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
      if (!foreground || active) return;
      const controller = new AbortController();
      active = controller;
      api.notificationCount(controller.signal).then(count => {
        if (!controller.signal.aborted && scope) {
          setResult(current => current?.scope === scope && current.count === count ? current : { scope, count });
        }
      }).catch(() => {
        // Keep the last count when a background check fails.
      }).finally(() => { active = undefined; });
    }
    check();
    const timer = setInterval(check, refreshInterval);
    const subscription = Platform.OS === 'web' ? undefined : AppState.addEventListener('change', check);
    if (Platform.OS === 'web') document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      active?.abort();
      subscription?.remove();
      if (Platform.OS === 'web') document.removeEventListener('visibilitychange', check);
    };
  }, [scope, revision, attempt]);

  return { count: scope && result?.scope === scope ? result.count : 0, refresh, refreshRevision: attempt };
}

export function NotificationBell({ count, onPress }: { count: number; onPress: () => void }) {
  const label = count === 1 ? t('Notificações, 1 não lida') : count ? t('Notificações, {0} não lidas', count) : t('Notificações');
  return <Pressable testID="notification-bell" accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={({ pressed }) => [styles.bell, pressed && ui.pressed]}>
    <Icon name="bell-outline" size={23} />
    {count > 0 && <View style={styles.badge}><Text style={styles.badgeText}>{count > 99 ? '99+' : count}</Text></View>}
  </Pressable>;
}

const alertKinds: Record<PushAlertRole, PushAlertKind[]> = {
  vendor: ['vendor_rating', 'application_approved', 'market_date_canceled', 'organizer_booking_canceled'],
  admin: ['application_received', 'vendor_booking_canceled'],
};
const alertLabels: Record<PushAlertKind, string> = {
  vendor_rating: 'Novas avaliações',
  application_approved: 'Decisões sobre inscrições',
  application_received: 'Inscrições pendentes',
  market_date_canceled: 'Datas de feiras canceladas',
  vendor_booking_canceled: 'Cancelamentos de expositores',
  organizer_booking_canceled: 'Remoções feitas por organizadores',
};

export function PushAlertSettings({ recipient, role, language, onContinue }: {
  recipient: string; role: PushAlertRole; language: Language; onContinue?: (permissionDenied: boolean) => void;
}) {
  const load = useCallback((signal: AbortSignal) => readPushAlerts(recipient, role, signal), [recipient, role]);
  const result = useResource(load, 0, notificationPushAvailable);
  const { reload } = result;
  const [draft, setDraft] = useState<PushAlertKind[]>();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [needsSettings, setNeedsSettings] = useState(false);
  const [error, setError] = useState('');
  const current = result.value;
  const selected = draft ?? current?.kinds ?? [];
  const enabling = selected.some(kind => !current?.kinds.includes(kind));
  const dirty = !!current && (enabling || selected.length !== current.kinds.length);

  useEffect(() => {
    const listener = AppState.addEventListener('change', state => { if (state === 'active') reload(); });
    return () => listener.remove();
  }, [reload]);

  async function save() {
    if (busy || !current) return;
    if (!dirty && (!onContinue || !selected.length || current.allowed)) {
      if (onContinue) onContinue(false);
      return;
    }
    setBusy(true);
    setError('');
    setNeedsSettings(false);
    try {
      const didSave = await savePushAlerts(recipient, role, language, selected, enabling || (!!onContinue && !current.allowed && !!selected.length));
      if (onContinue) { onContinue(!didSave); return; }
      if (didSave) {
        setDraft(undefined);
        setSaved(true);
      }
      setNeedsSettings(!didSave);
      reload();
    } catch {
      setError(t('Não foi possível salvar os alertas. Tente novamente.'));
    } finally { setBusy(false); }
  }

  if (onContinue && !notificationPushAvailable) return <>
    <Text style={ui.body}>{t('Os alertas no aparelho podem ser configurados no aplicativo móvel.')}</Text>
    <Button variant="secondary" onPress={() => onContinue(false)}>{t('Agora não')}</Button>
  </>;

  return <>
    <Text style={ui.body}>{t(Platform.OS === 'web' ? 'Nesta prévia, as escolhas são salvas neste navegador.' :
      'Escolha quais alertas deseja receber neste aparelho.')}</Text>
    <NetworkState {...result} retry={reload} />
    {current && <>
      <CardList>{alertKinds[role].map(kind => {
        const checked = selected.includes(kind);
        const label = t(alertLabels[kind]);
        return <Pressable key={kind} testID={`push-alert-${kind}`} accessibilityRole="switch" accessibilityLabel={label}
          aria-checked={checked} accessibilityState={{ checked, disabled: busy }} disabled={busy}
          onPress={() => {
            setDraft(checked ? selected.filter(value => value !== kind) : [...selected, kind]);
            setSaved(false);
            setError('');
          }} style={({ pressed }) => [ui.inlineField, pressed && ui.pressed]}>
          <Text style={ui.pickerValue}>{label}</Text>
          <Icon name={checked ? 'toggle-switch' : 'toggle-switch-off-outline'} size={30} tint={checked ? color.green : color.muted} />
        </Pressable>;
      })}</CardList>
      <Button busy={busy} disabled={!dirty && !onContinue} onPress={() => void save()}>
        {t(onContinue ? 'Salvar e continuar' : 'Salvar alertas')}
      </Button>
    </>}
    {onContinue && <Button variant="secondary" disabled={busy} onPress={() => onContinue(false)}>{t('Agora não')}</Button>}
    {current && !current.allowed && (needsSettings || current.kinds.length > 0) && <>
      <Text style={ui.body}>{t('Permita notificações para o ComaBem nas configurações do aparelho.')}</Text>
      <Button variant="secondary" onPress={() => void Linking.openSettings().catch(failure => setError(errorMessage(failure)))}>{t('Abrir Ajustes')}</Button>
    </>}
    {saved && <Text accessibilityLiveRegion="polite" style={ui.body}>{t('Alertas salvos.')}</Text>}
    <ErrorText>{error}</ErrorText>
  </>;
}

function removalCopy(item: OrganizerBookingRemoval) {
  return item.all_bookings
    ? t('{0} removeu {1} de todas as próximas participações.', item.market_name, item.vendor_name)
    : t('{0} removeu {1} da data de {2}.', item.market_name, item.vendor_name, displayDate(item.event_days[0]));
}

export function BookingRemovalDetails({ notice }: { notice: OrganizerBookingRemoval }) {
  return <Panel>
    <Text style={ui.body}>{removalCopy(notice)}</Text>
    <Text accessibilityRole="header" style={ui.label}>{t('Datas afetadas')}</Text>
    {notice.event_days.map(day => <Text key={day} style={ui.body}>{displayDate(day)}</Text>)}
  </Panel>;
}

function notificationCopy(item: AppNotification): { title: string; message: string; icon: IconName } {
  switch (item.kind) {
    case 'vendor_rating':
      return { title: t('Nova avaliação'), message: t('{0} recebeu uma avaliação de {1} de 5.', item.vendor_name, item.rating_stars), icon: 'star-outline' };
    case 'application_received':
      return { title: t('Nova inscrição'), message: t('{0} se inscreveu para uma vaga em {1}.', item.vendor_name, item.market_name), icon: 'storefront-outline' };
    case 'application_approved':
      return { title: t('Inscrição aprovada'), message: t('{0} aprovou a inscrição de {1}.', item.market_name, item.vendor_name), icon: 'check-circle-outline' };
    case 'application_rejected':
      return { title: t('Inscrição recusada'), message: t('{0} recusou a inscrição de {1}.', item.market_name, item.vendor_name), icon: 'close-circle-outline' };
    case 'market_date_canceled':
      return { title: t('Data da feira cancelada'), message: t('{0} cancelou a data de {1}.', item.market_name, displayDate(item.event_day)), icon: 'calendar-remove-outline' };
    case 'vendor_booking_canceled':
      return { title: t('Participação cancelada pelo expositor'),
        message: t('{0} cancelou sua participação em {1} na data de {2}.', item.vendor_name, item.market_name, displayDate(item.event_day)),
        icon: 'close-circle-outline' };
    case 'organizer_booking_canceled':
      return { title: t(item.all_bookings ? 'Todas as próximas participações removidas' : 'Participação removida pelo organizador'),
        message: removalCopy(item), icon: 'close-circle-outline' };
  }
}

export function NotificationInbox({ onOpen, onClear, refreshRevision, renderPage, scrollToTop, openInvites }: {
  onOpen: (item: AppNotification) => void; onClear: () => void; refreshRevision: number;
  renderPage: RenderPage; scrollToTop: () => void;
  openInvites?: () => void;
}) {
  const [cursors, setCursors] = useState<string[]>([]);
  const before = cursors.at(-1) ?? null;
  const [page, setPage] = useState<{ before: string | null; rows: AppNotification[] }>();
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [newAlerts, setNewAlerts] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const activeMutation = useRef<AbortController | null>(null);
  const activeRefresh = useRef<AbortController | null>(null);
  const newestSeen = useRef<string | undefined>(undefined);
  const rows = page?.before === before ? page.rows : undefined;
  const items = rows?.slice(0, pageSize) ?? [];
  const next = rows && rows.length > pageSize ? items.at(-1)?.id : undefined;
  const clock = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' });

  const refresh = useCallback(async (manual = false) => {
    if (activeMutation.current || activeRefresh.current) return;
    const controller = new AbortController();
    activeRefresh.current = controller;
    setRefreshing(manual);
    try {
      const current = await api.notifications(before, controller.signal);
      if (controller.signal.aborted) return;
      setPage({ before, rows: current });
      setError('');
      const latest = before === null ? current : await api.notifications(null, controller.signal);
      if (controller.signal.aborted) return;
      const id = latest[0]?.id;
      if (before === null) {
        newestSeen.current = id;
        setNewAlerts(false);
      } else if (id && id !== newestSeen.current) setNewAlerts(true);
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      if (activeRefresh.current === controller) {
        activeRefresh.current = null;
        setRefreshing(false);
      }
    }
  }, [before]);

  useEffect(() => {
    function check() {
      const foreground = Platform.OS === 'web' ? document.visibilityState === 'visible'
        : AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
      if (foreground) void refresh();
    }
    check();
    const timer = setInterval(check, refreshInterval);
    const subscription = Platform.OS === 'web' ? undefined : AppState.addEventListener('change', check);
    if (Platform.OS === 'web') document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      activeRefresh.current?.abort();
      activeRefresh.current = null;
      subscription?.remove();
      if (Platform.OS === 'web') document.removeEventListener('visibilitychange', check);
    };
  }, [refresh, refreshRevision, attempt]);

  useEffect(() => () => { activeMutation.current?.abort(); activeMutation.current = null; }, []);

  async function clearAll() {
    if (activeMutation.current) return;
    activeRefresh.current?.abort();
    activeRefresh.current = null;
    setRefreshing(false);
    const controller = new AbortController();
    activeMutation.current = controller;
    setBusy(true);
    setError('');
    try {
      await api.clearNotifications(controller.signal);
      if (controller.signal.aborted) return;
      newestSeen.current = undefined;
      setPage({ before: null, rows: [] });
      setNewAlerts(false);
      setCursors([]);
      setAttempt(value => value + 1);
      onClear();
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      if (activeMutation.current === controller) activeMutation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function navigate(nextCursors: string[]) {
    setCursors(nextCursors);
    setError('');
    scrollToTop();
  }

  return renderPage(<>
    {openInvites && <Button variant="secondary" icon="email-outline" onPress={openInvites}>{t('Convites de feiras')}</Button>}
    <NetworkState loading={!rows && !error} error={!rows ? error : undefined} retry={() => void refresh(true)} />
    {rows?.length === 0 && <Empty icon="bell-outline" title={t('Nenhuma notificação')}
      body={t('As novidades sobre inscrições, cancelamentos e avaliações aparecerão aqui.')} />}
    {!!rows && <ErrorText>{error}</ErrorText>}
    {Platform.OS === 'web' && <Button variant="secondary" busy={refreshing} disabled={!!busy}
      onPress={() => void refresh(true)}>{t('Atualizar alertas')}</Button>}
    {items.length > 0 && <Button variant="secondary" busy={busy} onPress={() => void clearAll()}>{t('Limpar todas')}</Button>}
    <CardList>{items.map(item => {
      const { title, message, icon } = notificationCopy(item);
      const dates = 'application_dates' in item
        ? [...new Set(item.application_dates?.map(date => date.day))].sort().map(displayDate).join(' · ')
        : '';
      return <Pressable key={item.id} accessibilityRole="button"
        accessibilityLabel={[title, message, dates, !item.read && t('Não lida')].filter(Boolean).join('. ')}
        disabled={busy} onPress={() => { if (!activeMutation.current) onOpen(item); }}
        style={({ pressed }) => [styles.item, !item.read && styles.unread, pressed && ui.pressed]}>
        <Icon name={icon} size={22} />
        <View style={styles.copy}>
          <Text style={ui.label}>{title}</Text>
          <Text style={ui.body}>{message}</Text>
          {!!dates && <Text style={ui.small}>{dates}</Text>}
          {item.kind === 'organizer_booking_canceled' && item.all_bookings && <Text style={ui.small}>
            {item.event_days.slice(0, 3).map(displayDate).join(' · ')}
            {item.event_days.length > 3 && ' · ' + t('Mais {0} datas', item.event_days.length - 3)}
          </Text>}
          {'listing_title' in item && !!item.listing_title && <Text style={ui.small}>
            {item.listing_title === 'Convite particular' ? t('Convite particular') : item.listing_title}
          </Text>}
          <Text style={ui.small}>{clock.format(new Date(item.created_at))}</Text>
        </View>
        {!item.read && <View style={styles.dot} />}
        <Icon name="chevron-right" size={18} />
      </Pressable>;
    })}</CardList>
    {!!next && <Button variant="secondary" disabled={!!busy} onPress={() => navigate([...cursors, next])}>{t('Mais antigas')}</Button>}
    {cursors.length > 0 && <Button variant="secondary" disabled={!!busy} onPress={() => navigate(cursors.slice(0, -1))}>{t('Mais recentes')}</Button>}
  </>, {
    floatingAction: newAlerts && before !== null && <Button disabled={!!busy}
      onPress={() => navigate([])}>{t('Novos alertas')}</Button>,
    refreshControl: Platform.OS === 'web' ? undefined :
      <RefreshControl refreshing={refreshing} onRefresh={() => void refresh(true)} tintColor={color.green} />,
  });
}

const styles = StyleSheet.create({
  bell: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, backgroundColor: color.light },
  badge: { position: 'absolute', top: 0, right: -2, minWidth: 18, minHeight: 18, borderRadius: 10,
    paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', backgroundColor: color.danger, borderWidth: 1, borderColor: color.white },
  badgeText: { color: color.white, fontSize: 10, lineHeight: 14, fontWeight: '800' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 16,
    borderWidth: 1, borderColor: color.border, backgroundColor: color.white },
  unread: { backgroundColor: color.light },
  copy: { flex: 1, minWidth: 0, gap: 3 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: color.danger },
});
