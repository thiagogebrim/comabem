import AsyncStorage from '@react-native-async-storage/async-storage';
import { bostonQaEnabled, type PushAlertKind, type PushAlertRole } from './circuito-api';
import type { Language } from './circuito-language';

export const notificationPushAvailable = bostonQaEnabled;
const previewKey = (recipient: string, role: PushAlertRole) => `comabem.qa.push-alerts.${recipient}.${role}`;

export async function readPushAlerts(recipient: string, role: PushAlertRole, _signal: AbortSignal):
Promise<{ kinds: PushAlertKind[]; allowed: boolean }> {
  const stored = bostonQaEnabled ? await AsyncStorage.getItem(previewKey(recipient, role)) : null;
  return { kinds: stored ? JSON.parse(stored) : [], allowed: bostonQaEnabled };
}

export async function savePushAlerts(recipient: string, role: PushAlertRole, _language: Language,
  kinds: PushAlertKind[], _enabling: boolean): Promise<boolean> {
  if (!bostonQaEnabled) return false;
  await AsyncStorage.setItem(previewKey(recipient, role), JSON.stringify(kinds));
  return true;
}
export async function disconnectPushAlerts(_recipient: string): Promise<void> {}
export function observeNotificationPush(
  _recipient: string, _role: PushAlertRole, _language: Language, _onOpen: (id: string) => void, _onReceive: () => void,
): () => void { return () => {}; }
