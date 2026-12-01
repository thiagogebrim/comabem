import * as Location from 'expo-location';
import { Platform } from 'react-native';
import type { Point } from './model';

const denied = 'Permita o acesso à localização nas configurações do navegador ou do aparelho, ou escolha uma cidade.';
const unavailable = 'Não foi possível localizar seu aparelho. Tente novamente ou escolha uma cidade.';

export async function readDevicePoint(): Promise<Point> {
  if (Platform.OS === 'web') {
    if (!window.isSecureContext || !navigator.geolocation) {
      throw new Error('A localização no navegador precisa de uma página HTTPS ou do endereço local no computador. Você também pode escolher uma cidade.');
    }
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(({ coords }) => {
        resolve({ lat: coords.latitude, lng: coords.longitude });
      }, error => reject(new Error(error.code === 1 ? denied : unavailable)), {
        maximumAge: 60_000, timeout: 12_000,
      });
    });
  }

  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) throw new Error(denied);
  if (!await Location.hasServicesEnabledAsync()) {
    throw new Error('Ative a localização no aparelho ou escolha uma cidade.');
  }
  try {
    const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    return { lat: coords.latitude, lng: coords.longitude };
  } catch {
    throw new Error(unavailable);
  }
}
