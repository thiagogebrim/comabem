import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { LocationPreference } from './circuito-discovery-location';
import { validPoint, type City } from './model';

export const DefaultCityContext = createContext<City | undefined>(undefined);
export const useDefaultCity = () => useContext(DefaultCityContext);

const locationKey = (scope: string, accountId: string) => `comabem.${scope}.${accountId}`;

function parseLocationPreference(value: string | null): LocationPreference | undefined {
  if (!value) return;
  try {
    const saved = JSON.parse(value);
    if (saved?.mode === 'device') return { mode: 'device' };
    if (saved?.mode === 'manual') {
      const city = saved.city;
      const validCity = city && Number.isInteger(city.id) && typeof city.name === 'string' && typeof city.state === 'string';
      return { mode: 'manual', city: city === null ? null : validCity ? city : undefined };
    }
    if (saved?.mode === 'gps' && saved.point && validPoint(saved.point)) {
      return { mode: 'gps', point: saved.point, localityName: typeof saved.localityName === 'string' ? saved.localityName : undefined };
    }
  } catch {
    return undefined;
  }
}

export function useProfileLocationPreference(accountId?: string) {
  return useLocationPreference(accountId, 'profile-location');
}

export function useDiscoveryLocationPreference(accountId = 'guest') {
  return useLocationPreference(accountId, 'discovery-location');
}

function useLocationPreference(accountId: string | undefined, scope: string) {
  const [state, setState] = useState<{ accountId: string; value?: LocationPreference }>();

  useEffect(() => {
    if (!accountId) return;
    let active = true;
    void AsyncStorage.getItem(locationKey(scope, accountId)).catch(() => null).then(saved => {
      if (active) {
        setState(current => current?.accountId === accountId ? current : { accountId, value: parseLocationPreference(saved) });
      }
    });
    return () => { active = false; };
  }, [accountId, scope]);

  const remember = useCallback((value: LocationPreference) => {
    if (!accountId) return;
    setState({ accountId, value });
    const stored = value.mode === 'gps' ? {
      ...value,
      point: { lat: Number(value.point.lat.toFixed(3)), lng: Number(value.point.lng.toFixed(3)) },
    } : value;
    void AsyncStorage.setItem(locationKey(scope, accountId), JSON.stringify(stored)).catch(() => {});
  }, [accountId, scope]);

  return {
    preference: state?.accountId === accountId ? state?.value : undefined,
    ready: !accountId || state?.accountId === accountId,
    remember,
  };
}
