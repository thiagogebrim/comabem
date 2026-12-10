import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { reverseLocality } from './circuito-geocoding';
import { readDevicePoint } from './circuito-location';
import { cityAtDevicePoint, loadDeviceLocality, localityAtDevicePoint } from './locations';
import type { City, Point } from './model';

type Selection =
  | { source: 'manual'; city?: City }
  | { source: 'device'; point: Point; city?: City; localityName?: string };
type LocationAttempt = 'initial' | 'manual' | 'foreground';
export type LocationPreference = { mode: 'manual'; city?: City | null }
  | { mode: 'gps'; point: Point; localityName?: string } | { mode: 'device' };

export function useDiscoveryLocation(visible: boolean, fallbackCity?: City, {
  preference, selectionKey, remember,
}: { preference?: LocationPreference; selectionKey?: string; remember?: (value: LocationPreference) => void } = {}) {
  const [choice, setChoice] = useState<{ key?: string; selection: Selection }>();
  const selection = choice && choice.key === selectionKey ? choice.selection : undefined;
  const remembered = preference?.mode === 'gps' ? preference : undefined;
  const [activity, setActivity] = useState<{ key?: string; status: 'locating' | 'done' | 'updated'; error?: string }>();
  const currentActivity = activity?.key === selectionKey ? activity : undefined;
  const status = currentActivity?.status ?? 'idle';
  const [refreshRevision, setRefreshRevision] = useState(0);
  const [locality, setLocality] = useState<{ lat: number; lng: number; name: string }>();
  const initialAttempt = useRef(false);
  const followDevice = useRef(true);
  const activeRequest = useRef<symbol | undefined>(undefined);

  useEffect(() => {
    initialAttempt.current = false;
    followDevice.current = true;
    activeRequest.current = undefined;
  }, [selectionKey]);

  const updatePosition = useCallback(async (attempt: LocationAttempt) => {
    const requestPermission = attempt !== 'foreground';
    if (!requestPermission && (!followDevice.current || activeRequest.current !== undefined)) return;

    const request = Symbol();
    activeRequest.current = request;
    if (requestPermission) {
      initialAttempt.current = true;
      setActivity({ key: selectionKey, status: 'locating' });
    }

    let result: 'done' | 'updated' = 'done';
    let error: string | undefined;
    try {
      const point = await readDevicePoint({ requestPermission });
      if (!point || activeRequest.current !== request) return;
      followDevice.current = true;
      if (!requestPermission) setActivity(activity => activity?.error ? { ...activity, error: undefined } : activity);
      const city = cityAtDevicePoint(point);
      const localityName = city ? undefined : localityAtDevicePoint(point);
      setChoice(current => current?.key === selectionKey && current?.selection.source === 'device' &&
        current.selection.point.lat === point.lat && current.selection.point.lng === point.lng
        ? current : { key: selectionKey, selection: { source: 'device', point, city, localityName } });
      if (attempt === 'manual') {
        remember?.({ mode: 'device' });
        setRefreshRevision(value => value + 1);
        result = 'updated';
      }
    } catch (failure) {
      if (requestPermission && activeRequest.current === request) {
        error = failure instanceof Error ? failure.message : 'Escolha uma cidade para encontrar feiras.';
      }
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = undefined;
        if (requestPermission) setActivity({ key: selectionKey, status: result, error });
      }
    }
  }, [remember, selectionKey]);

  const automatic = (!preference || preference.mode === 'device') && selection?.source !== 'manual';
  useEffect(() => {
    if (!visible || !automatic) return;
    const refresh = () => { void updatePosition(initialAttempt.current ? 'foreground' : 'initial'); };

    if (Platform.OS === 'web') {
      const onVisibility = () => {
        if (document.visibilityState === 'visible') refresh();
      };
      onVisibility();
      document.addEventListener('visibilitychange', onVisibility);
      return () => document.removeEventListener('visibilitychange', onVisibility);
    }

    if (AppState.currentState !== 'background' && AppState.currentState !== 'inactive') refresh();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
    });
    return () => subscription.remove();
  }, [automatic, updatePosition, visible]);

  const chooseCity = useCallback((city?: City) => {
    initialAttempt.current = true;
    followDevice.current = false;
    activeRequest.current = undefined;
    setActivity({ key: selectionKey, status: 'done' });
    setChoice({ key: selectionKey, selection: { source: 'manual', city } });
    remember?.({ mode: 'manual', city: city ?? null });
  }, [remember, selectionKey]);

  const locate = useCallback(() => updatePosition('manual'), [updatePosition]);
  const point = selection ? (selection.source === 'device' ? selection.point : undefined) : remembered?.point;
  const manualCity = preference?.mode === 'manual' ? preference.city : undefined;
  const city = selection ? selection.city : remembered ? cityAtDevicePoint(remembered.point)
    : manualCity === undefined ? fallbackCity : manualCity ?? undefined;
  const localName = selection?.source === 'device' ? selection.localityName
    : !selection && remembered && !city ? remembered.localityName ?? localityAtDevicePoint(remembered.point) : undefined;
  const lookupPoint = point && !city && !localName ? point : undefined;
  const regionLat = lookupPoint ? Number(lookupPoint.lat.toFixed(3)) : undefined;
  const regionLng = lookupPoint ? Number(lookupPoint.lng.toFixed(3)) : undefined;

  useEffect(() => {
    if (regionLat === undefined || regionLng === undefined) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    const point = { lat: regionLat, lng: regionLng };
    void loadDeviceLocality(point).then(name => name ?? reverseLocality(point, controller.signal)).then(name => {
      if (name && !controller.signal.aborted) setLocality({ lat: regionLat, lng: regionLng, name });
    }).catch(() => {}).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [regionLat, regionLng, refreshRevision]);

  return {
    city,
    point,
    allCities: selection ? selection.source === 'manual' && !selection.city : manualCity === null,
    localityName: localName ?? (locality && locality.lat === regionLat && locality.lng === regionLng ? locality.name : undefined),
    waitingForLocation: visible && automatic && !selection && (status === 'idle' || status === 'locating'),
    locating: status === 'locating',
    locationUpdated: status === 'updated',
    refreshRevision,
    locationError: currentActivity?.error ?? '',
    chooseCity,
    locate,
  };
}

export type DiscoveryLocation = ReturnType<typeof useDiscoveryLocation>;
