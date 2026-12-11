import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

export const invitationOrigin = 'https://comabem-3dm.pages.dev';
const pendingLinkKey = 'comabem.pending-invite';
const pendingLinkLifetime = 7 * 24 * 60 * 60 * 1000;
const tokenPattern = /^[0-9a-f]{64}$/;

export type InviteReference = { id: string; token?: string; request?: string };

export function inviteToken(url: string, webOrigin?: string) {
  try {
    const location = new URL(url);
    if (location.origin !== invitationOrigin && location.origin !== webOrigin) return undefined;
    return /^\/convites\/([0-9a-f]{64})\/?$/.exec(location.pathname)?.[1];
  } catch { return undefined; }
}

export function inviteUrl(token: string) {
  return invitationOrigin + '/convites/' + token;
}

export async function rememberInviteLink(token?: string) {
  try {
    const stored = token ? JSON.stringify({ token, until: Date.now() + pendingLinkLifetime }) : null;
    if (Platform.OS === 'web') {
      if (stored) window.sessionStorage.setItem(pendingLinkKey, stored);
      else window.sessionStorage.removeItem(pendingLinkKey);
    } else if (stored) await AsyncStorage.setItem(pendingLinkKey, stored);
    else await AsyncStorage.removeItem(pendingLinkKey);
  } catch { /* The open invitation is still available in memory. */ }
}

export async function restoreInviteLink(): Promise<string | undefined> {
  try {
    const stored = Platform.OS === 'web' ? window.sessionStorage.getItem(pendingLinkKey) : await AsyncStorage.getItem(pendingLinkKey);
    if (!stored) return undefined;
    const { token, until } = JSON.parse(stored);
    if (typeof token === 'string' && tokenPattern.test(token) && until > Date.now()) return token;
    await rememberInviteLink();
  } catch { /* Invalid or unavailable storage does not prevent sign-in. */ }
}
