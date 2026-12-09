import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import { AndroidImportance } from 'expo-notifications';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import { api, type PushAlertKind, type PushAlertRole } from './circuito-api';
import type { Language } from './circuito-language';

const installationKey = 'comabem.rating-push.installation';
const recipientKey = 'comabem.rating-push.recipient';
const androidChannels: Record<PushAlertKind, { id: string; labels: Record<Language, string> }> = {
  vendor_rating: { id: 'vendor-ratings', labels: { en: 'Vendor ratings', 'pt-BR': 'Avaliações de expositores' } },
  application_approved: { id: 'application-approved', labels: { en: 'Application decisions', 'pt-BR': 'Decisões sobre inscrições' } },
  application_received: { id: 'application-received', labels: { en: 'Pending applications', 'pt-BR': 'Inscrições pendentes' } },
  market_date_canceled: { id: 'market-date-canceled', labels: { en: 'Canceled market dates', 'pt-BR': 'Datas de feiras canceladas' } },
  vendor_booking_canceled: { id: 'vendor-booking-canceled', labels: { en: 'Canceled vendor bookings', 'pt-BR': 'Cancelamentos de expositores' } },
  organizer_booking_canceled: { id: 'organizer-booking-canceled', labels: { en: 'Bookings removed by organizers', 'pt-BR': 'Remoções feitas por organizadores' } },
};
export const notificationPushAvailable = Platform.OS === 'ios'
  || (Platform.OS === 'android' && Constants.expoConfig?.extra?.androidRatingPush === true);
let operation: Promise<unknown> = Promise.resolve();

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false,
  }),
});

function serial<T>(run: () => Promise<T>): Promise<T> {
  const next = operation.then(run);
  operation = next.catch(() => {});
  return next;
}

export async function readPushAlerts(recipient: string, role: PushAlertRole, signal: AbortSignal) {
  const [device, permission] = await Promise.all([
    AsyncStorage.getItem(installationKey), Notifications.getPermissionsAsync(),
  ]);
  const kinds = device ? await api.pushAlertPreferences(device, recipient, role, signal) : [];
  return { kinds, allowed: permission.granted };
}

async function expoToken(devicePushToken?: Notifications.DevicePushToken) {
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  return (await Notifications.getExpoPushTokenAsync({ projectId, devicePushToken })).data;
}

export function savePushAlerts(recipient: string, role: PushAlertRole, language: Language, kinds: PushAlertKind[], enabling: boolean) {
  return serial(async () => {
    if (Platform.OS === 'android' && enabling) {
      for (const kind of kinds) {
        const channel = androidChannels[kind];
        await Notifications.setNotificationChannelAsync(channel.id, {
          name: channel.labels[language], importance: AndroidImportance.HIGH, sound: 'default',
        });
      }
    }
    let permission = await Notifications.getPermissionsAsync();
    if (enabling && !permission.granted && permission.canAskAgain) permission = await Notifications.requestPermissionsAsync();
    if (enabling && !permission.granted) return false;

    const device = await AsyncStorage.getItem(installationKey) ?? randomUUID();
    await AsyncStorage.setItem(installationKey, device);
    const token = enabling ? await expoToken() : null;
    if (token) await AsyncStorage.setItem(recipientKey, recipient);
    await api.configurePushAlerts(device, recipient, role, language, kinds, token);
    return true;
  });
}

async function unregister(recipient: string) {
  if (await AsyncStorage.getItem(recipientKey) !== recipient) return;
  const device = await AsyncStorage.getItem(installationKey);
  if (device) await api.unregisterPushAlerts(device, recipient);
  await AsyncStorage.removeItem(recipientKey);
}

export function disconnectPushAlerts(recipient: string) {
  return serial(() => unregister(recipient));
}

function notificationId(notification: Notifications.Notification) {
  const data = notification.request.content.data;
  return typeof data?.type === 'string' && (data.type === 'application_rejected' || Object.hasOwn(androidChannels, data.type))
    && typeof data.id === 'string' && /^[1-9]\d{0,18}$/.test(data.id)
    ? data.id : undefined;
}

export function observeNotificationPush(recipient: string, role: PushAlertRole, language: Language,
  onOpen: (id: string) => void, onReceive: () => void) {
  let active = true;
  function sync(deviceToken?: Notifications.DevicePushToken) {
    void serial(async () => {
      if (!active || await AsyncStorage.getItem(recipientKey) !== recipient) return;
      const device = await AsyncStorage.getItem(installationKey);
      if (device && active) {
        const permission = await Notifications.getPermissionsAsync();
        const token = permission.granted ? await expoToken(deviceToken) : null;
        if (active) await api.configurePushAlerts(device, recipient, role, language, null, token);
      }
    }).catch(() => {});
  }
  function open(response: Notifications.NotificationResponse | null) {
    if (response?.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const id = notificationId(response.notification);
    if (!id) return;
    Notifications.clearLastNotificationResponse();
    onOpen(id);
  }

  const responses = Notifications.addNotificationResponseReceivedListener(open);
  open(Notifications.getLastNotificationResponse());
  const received = Notifications.addNotificationReceivedListener(notification => { if (notificationId(notification)) onReceive(); });
  const tokens = Notifications.addPushTokenListener(token => sync(token));
  const appState = AppState.addEventListener('change', state => { if (state === 'active') sync(); });
  sync();
  return () => {
    active = false;
    responses.remove();
    received.remove();
    tokens.remove();
    appState.remove();
  };
}
