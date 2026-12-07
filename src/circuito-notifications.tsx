import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, errorMessage, type AppNotification } from './circuito-api';
import { locale, t, type Language } from './circuito-language';
import { disableRatingPush, enableRatingPush, isRatingPushEnabled } from './rating-push';
import { CardList, NetworkState, useResource } from './circuito-ui';
import { Button, color, Empty, ErrorText, Icon, styles as ui } from './ui';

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

  return { count: scope && result?.scope === scope ? result.count : 0, refresh };
}

export function NotificationBell({ count, onPress }: { count: number; onPress: () => void }) {
  const label = count === 1 ? t('Notificações, 1 não lida') : count ? t('Notificações, {0} não lidas', count) : t('Notificações');
  return <Pressable testID="notification-bell" accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={({ pressed }) => [styles.bell, pressed && ui.pressed]}>
    <Icon name="bell-outline" size={23} />
    {count > 0 && <View style={styles.badge}><Text style={styles.badgeText}>{count > 99 ? '99+' : count}</Text></View>}
  </Pressable>;
}

export function RatingPushPreference({ recipient, language }: { recipient: string; language: Language }) {
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [needsSettings, setNeedsSettings] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const check = () => {
      void isRatingPushEnabled(recipient).then(value => {
        if (active) {
          setEnabled(value);
          if (value) setNeedsSettings(false);
        }
      }).catch(() => { if (active) setEnabled(false); });
    };
    check();
    const listener = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    return () => { active = false; listener.remove(); };
  }, [recipient]);

  async function toggle() {
    if (busy || enabled === undefined) return;
    setBusy(true);
    setError('');
    setNeedsSettings(false);
    try {
      if (enabled) {
        await disableRatingPush(recipient);
        setEnabled(false);
      } else {
        const granted = await enableRatingPush(recipient, language);
        setEnabled(granted);
        setNeedsSettings(!granted);
      }
    } catch {
      setError(t('Não foi possível atualizar as notificações do iPhone. Tente novamente.'));
    } finally { setBusy(false); }
  }

  return <View style={styles.copy}>
    <Button variant="secondary" icon={enabled ? 'bell-off-outline' : 'bell-outline'}
      busy={busy} disabled={enabled === undefined} onPress={() => void toggle()}>
      {t(enabled ? 'Desativar alertas de avaliação no iPhone' : 'Ativar alertas de avaliação no iPhone')}
    </Button>
    {needsSettings && <>
      <Text style={ui.body}>{t('Permita notificações para o ComaBem nos Ajustes do iPhone.')}</Text>
      <Button variant="secondary" onPress={() => void Linking.openSettings()}>{t('Abrir Ajustes')}</Button>
    </>}
    <ErrorText>{error}</ErrorText>
  </View>;
}

export function NotificationInbox({ onOpen }: { onOpen: (item: AppNotification) => void }) {
  const [cursors, setCursors] = useState<string[]>([]);
  const before = cursors.at(-1) ?? null;
  const load = useCallback((signal: AbortSignal) => api.notifications(before, signal), [before]);
  const result = useResource(load);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reading = useRef<AbortController | null>(null);
  const items = result.value?.slice(0, pageSize) ?? [];
  const next = result.value && result.value.length > pageSize ? items.at(-1)?.id : undefined;
  const clock = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' });

  useEffect(() => () => { reading.current?.abort(); reading.current = null; }, []);

  async function open(item: AppNotification) {
    if (reading.current) return;
    if (item.read) { onOpen(item); return; }
    const controller = new AbortController();
    reading.current = controller;
    setBusy(true);
    setError('');
    try {
      await api.readNotification(item.id, controller.signal);
      if (!controller.signal.aborted) {
        result.reload();
        onOpen(item);
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      if (reading.current === controller) reading.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <>
    <NetworkState {...result} retry={result.reload} />
    {result.value?.length === 0 && <Empty icon="bell-outline" title={t('Nenhuma notificação')}
      body={t('As novidades sobre inscrições, vagas e avaliações aparecerão aqui.')} />}
    <ErrorText>{error}</ErrorText>
    <CardList>{items.map(item => {
      const application = item.kind === 'application_received';
      const rating = item.kind === 'vendor_rating';
      const title = t(rating ? 'Nova avaliação' : application ? 'Nova inscrição' : 'Inscrição aprovada');
      const message = rating ? t('{0} recebeu uma avaliação de {1} de 5.', item.vendor_name, item.rating_stars) : application
        ? t('{0} se inscreveu para uma vaga em {1}.', item.vendor_name, item.market_name)
        : t('{0} aprovou a inscrição de {1}.', item.market_name, item.vendor_name);
      return <Pressable key={item.id} accessibilityRole="button"
        accessibilityLabel={`${title}. ${message}${item.read ? '' : ' ' + t('Não lida') + '.'}`}
        disabled={busy} onPress={() => void open(item)}
        style={({ pressed }) => [styles.item, !item.read && styles.unread, pressed && ui.pressed]}>
        <Icon name={rating ? 'star-outline' : application ? 'storefront-outline' : 'check-circle-outline'} size={22} />
        <View style={styles.copy}>
          <Text style={ui.label}>{title}</Text>
          <Text style={ui.body}>{message}</Text>
          {!rating && !!item.listing_title && <Text style={ui.small}>{item.listing_title}</Text>}
          <Text style={ui.small}>{clock.format(new Date(item.created_at))}</Text>
        </View>
        {!item.read && <View style={styles.dot} />}
        <Icon name="chevron-right" size={18} />
      </Pressable>;
    })}</CardList>
    {!!next && <Button variant="secondary" disabled={busy} onPress={() => setCursors(current => [...current, next])}>{t('Mais antigas')}</Button>}
    {cursors.length > 0 && <Button variant="secondary" disabled={busy} onPress={() => setCursors(current => current.slice(0, -1))}>{t('Mais recentes')}</Button>}
  </>;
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
