import * as Location from 'expo-location';
import { Platform } from 'react-native';
import type { Point } from './model';

const denied = 'Permita o acesso à localização nas configurações do navegador ou do aparelho, ou escolha uma cidade.';
const unavailable = 'Não foi possível localizar seu aparelho. Tente novamente ou escolha uma cidade.';
const fixTimeoutMs = 12_000;

type DevicePointOptions = { requestPermission?: boolean };

export function readDevicePoint(options?: { requestPermission?: true }): Promise<Point>;
export function readDevicePoint(options: DevicePointOptions): Promise<Point | undefined>;
export async function readDevicePoint({ requestPermission = true }: DevicePointOptions = {}): Promise<Point | undefined> {
  try {
    return Platform.OS === 'web' ? await readBrowserPoint(requestPermission) : await readNativePoint(requestPermission);
  } catch (failure) {
    if (requestPermission) throw failure;
    return undefined;
  }
}

async function readBrowserPoint(requestPermission: boolean): Promise<Point | undefined> {
  const geolocation = typeof navigator === 'undefined' ? undefined : navigator.geolocation;
  if (typeof window === 'undefined' || !window.isSecureContext || !geolocation) {
    throw new Error('A localização no navegador precisa de uma página HTTPS ou do endereço local no computador. Você também pode escolher uma cidade.');
  }
  if (!requestPermission && (await navigator.permissions?.query({ name: 'geolocation' }))?.state !== 'granted') {
    return undefined;
  }
  return new Promise((resolve, reject) => {
    geolocation.getCurrentPosition(({ coords }) => {
      resolve({ lat: coords.latitude, lng: coords.longitude });
    }, error => reject(new Error(error.code === 1 ? denied : unavailable)), {
      maximumAge: 0, timeout: fixTimeoutMs,
    });
  });
}

async function readNativePoint(requestPermission: boolean): Promise<Point> {
  const current = await Location.getForegroundPermissionsAsync();
  const permission = requestPermission && !current.granted && current.canAskAgain
    ? await Location.requestForegroundPermissionsAsync() : current;
  if (!permission.granted) throw new Error(denied);
  if (!await Location.hasServicesEnabledAsync()) {
    throw new Error('Ative a localização no aparelho ou escolha uma cidade.');
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const position = Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced, mayShowUserSettingsDialog: requestPermission,
    });
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(unavailable)), fixTimeoutMs);
    });
    const { coords } = await Promise.race([position, timeout]);
    return { lat: coords.latitude, lng: coords.longitude };
  } catch {
    throw new Error(unavailable);
  } finally {
    clearTimeout(timer);
  }
}
