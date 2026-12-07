import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import * as Notifications from 'expo-notifications';
import { AppState } from 'react-native';
import { api } from './circuito-api';
import type { Language } from './circuito-language';

const installationKey = 'comabem.rating-push.installation';
const recipientKey = 'comabem.rating-push.recipient';
export const ratingPushAvailable = true;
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

function allowed(permission: Notifications.NotificationPermissionsStatus) {
  return permission.granted || permission.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL ||
    permission.ios?.status === Notifications.IosAuthorizationStatus.EPHEMERAL;
}

export async function isRatingPushEnabled(recipient: string) {
  return await AsyncStorage.getItem(recipientKey) === recipient && allowed(await Notifications.getPermissionsAsync());
}

async function register(recipient: string, language: Language, devicePushToken?: Notifications.DevicePushToken) {
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  const device = await AsyncStorage.getItem(installationKey) ?? randomUUID();
  const token = (await Notifications.getExpoPushTokenAsync({ projectId, devicePushToken })).data;
  await AsyncStorage.multiSet([[installationKey, device], [recipientKey, recipient]]);
  await api.registerRatingPush(device, recipient, token, language);
}

export function enableRatingPush(recipient: string, language: Language) {
  return serial(async () => {
    const current = await Notifications.getPermissionsAsync();
    if (!allowed(current) && (!current.canAskAgain || !allowed(await Notifications.requestPermissionsAsync()))) return false;
    await register(recipient, language);
    return true;
  });
}

async function unregister(recipient: string) {
  if (await AsyncStorage.getItem(recipientKey) !== recipient) return;
  const device = await AsyncStorage.getItem(installationKey);
  if (device) await api.unregisterRatingPush(device, recipient);
  await AsyncStorage.removeItem(recipientKey);
}

export function disableRatingPush(recipient: string) {
  return serial(() => unregister(recipient));
}

function ratingId(notification: Notifications.Notification) {
  const data = notification.request.content.data;
  return data?.type === 'vendor_rating' && typeof data.id === 'string' && /^[1-9]\d{0,17}$/.test(data.id)
    ? data.id : undefined;
}

export function observeRatingPush(recipient: string, language: Language, onOpen: (id: string) => void, onReceive: () => void) {
  let active = true;
  function sync(deviceToken?: Notifications.DevicePushToken) {
    void serial(async () => {
      if (!active || await AsyncStorage.getItem(recipientKey) !== recipient) return;
      if (allowed(await Notifications.getPermissionsAsync())) await register(recipient, language, deviceToken);
      else await unregister(recipient);
    }).catch(() => {});
  }
  function open(response: Notifications.NotificationResponse | null) {
    if (response?.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const id = ratingId(response.notification);
    if (!id) return;
    Notifications.clearLastNotificationResponse();
    onOpen(id);
  }

  const responses = Notifications.addNotificationResponseReceivedListener(open);
  open(Notifications.getLastNotificationResponse());
  const received = Notifications.addNotificationReceivedListener(notification => { if (ratingId(notification)) onReceive(); });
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
