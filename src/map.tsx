import { t } from './circuito-language';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, Image, Linking, PanResponder, Platform, Pressable, StyleSheet, Text, View,
  type GestureResponderEvent, type PanResponderGestureState } from 'react-native';
import { cityCenter, hasCityCenter } from './locations';
import { MapGestureContext } from './map-gestures';
import { validPoint, type City, type Point } from './model';
import { Button, color, Icon, IconButton, styles as ui } from './ui';

const tile = 256;
const tilesUrl = process.env.EXPO_PUBLIC_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const attribution = process.env.EXPO_PUBLIC_MAP_ATTRIBUTION || '© OpenStreetMap contributors';
const attributionUrl = process.env.EXPO_PUBLIC_MAP_ATTRIBUTION_URL || 'https://www.openstreetmap.org/copyright';
const mapHeaders = Platform.OS === 'web' ? undefined : { 'User-Agent': 'ComaBem/1.0 (app.circuito.feiras)' };
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const initialZoom = 14;
function project(point: Point, scale: number) {
  const sinus = Math.sin(point.lat * Math.PI / 180);
  return {
    x: (point.lng + 180) / 360 * scale,
    y: (0.5 - Math.log((1 + sinus) / (1 - sinus)) / (4 * Math.PI)) * scale,
  };
}
function unproject(x: number, y: number, scale: number): Point {
  return {
    lat: Number((Math.atan(Math.sinh(Math.PI * (1 - 2 * y / scale))) * 180 / Math.PI).toFixed(6)),
    lng: Number((x / scale * 360 - 180).toFixed(6)),
  };
}

type MapMarker = { id: string; name: string; point: Point; onPress: () => void };
export function MapPicker({ city, point, onChange, markers }: {
  city?: City; point: Point | null; onChange?: (point: Point) => void; markers?: MapMarker[];
}) {
  const [center, setCenter] = useState(() => point ?? (city ? cityCenter(city) : { lat: -14.2, lng: -51.9 }));
  const [zoom, setZoom] = useState(() => markers ? 9 : point || (city && hasCityCenter(city)) ? initialZoom : 8);
  const [width, setWidth] = useState(0);
  const [offset] = useState(() => new Animated.ValueXY());
  const setScrollLocked = useContext(MapGestureContext);
  const dragging = useRef(false);
  const moved = useRef(false);
  const changePoint = useRef(onChange);
  useLayoutEffect(() => { changePoint.current = onChange; }, [onChange]);
  useEffect(() => () => { if (dragging.current && Platform.OS !== 'web') setScrollLocked(false); }, [setScrollLocked]);
  const height = 246;
  const scale = tile * 2 ** zoom;
  const pixel = project(center, scale);
  const left = pixel.x - width / 2;
  const top = pixel.y - height / 2;
  const images = [];
  const padding = tile / 2;
  for (let x = Math.floor((left - padding) / tile); width > 0 && x * tile < left + width + padding; x++) {
    for (let y = Math.floor((top - padding) / tile); y * tile < top + height + padding; y++) {
      if (x < 0 || y < 0 || x >= 2 ** zoom || y >= 2 ** zoom) continue;
      images.push(<Image key={zoom + '/' + x + '/' + y} accessibilityIgnoresInvertColors
        source={{ uri: tilesUrl.replace('{z}', String(zoom)).replace('{x}', String(x)).replace('{y}', String(y)), headers: mapHeaders }}
        style={[styles.tile, { left: x * tile - left, top: y * tile - top }]} />);
    }
  }
  const marker = point && !markers ? project(point, scale) : null;
  const startGesture = useCallback(() => {
    moved.current = false;
    dragging.current = true;
    if (Platform.OS !== 'web') setScrollLocked(true);
  }, [setScrollLocked]);
  const endGesture = useCallback(() => {
    offset.setValue({ x: 0, y: 0 });
    dragging.current = false;
    if (Platform.OS !== 'web') setScrollLocked(false);
  }, [offset, setScrollLocked]);
  const moveGesture = useCallback((_event: GestureResponderEvent, gesture: PanResponderGestureState) => {
    moved.current ||= Math.hypot(gesture.dx, gesture.dy) > 5;
    if (moved.current) offset.setValue({ x: gesture.dx, y: gesture.dy });
  }, [offset]);
  const releaseGesture = useCallback((event: GestureResponderEvent, gesture: PanResponderGestureState) => {
    if (moved.current || Math.hypot(gesture.dx, gesture.dy) > 5) {
      const next = unproject(pixel.x - gesture.dx, pixel.y - gesture.dy, scale);
      setCenter({ lat: clamp(next.lat, -35, 6), lng: clamp(next.lng, -75, -28) });
    } else {
      const next = unproject(left + event.nativeEvent.locationX, top + event.nativeEvent.locationY, scale);
      if (validPoint(next)) changePoint.current?.(next);
    }
    endGesture();
  }, [endGesture, left, pixel.x, pixel.y, scale, top]);
  // PanResponder stores the callbacks here and invokes them only during gestures.
  // eslint-disable-next-line react-hooks/refs
  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponderCapture: (_event, gesture) => Math.hypot(gesture.dx, gesture.dy) > 5,
    onPanResponderGrant: startGesture,
    onPanResponderTerminationRequest: () => false,
    onPanResponderMove: moveGesture,
    onPanResponderRelease: releaseGesture,
    onPanResponderTerminate: endGesture,
  }), [startGesture, moveGesture, releaseGesture, endGesture]);
  const movingLayer = [StyleSheet.absoluteFill, { transform: offset.getTranslateTransform() }];
  return <View style={styles.group}>
    {!markers && onChange && <Text style={ui.small}>{t('Arraste o mapa e toque no local para marcar o ponto.')}</Text>}
    <View style={styles.map} accessibilityLabel={markers ? t('Mapa de feiras') : onChange ? t('Mapa para marcar o ponto') : t('Mapa da localização')}
      onLayout={event => setWidth(event.nativeEvent.layout.width)} {...responder.panHandlers}>
      <Animated.View pointerEvents="none" style={movingLayer}>
        {images}
        {marker && <View style={[styles.marker, { left: marker.x - left - 13, top: marker.y - top - 28 }]}>
          <Icon name="map-marker" size={28} tint={color.danger} />
        </View>}
      </Animated.View>
      {!markers && !marker && <View pointerEvents="none" style={styles.crosshair}>
        <Icon name="crosshairs" size={22} tint={color.green} />
      </View>}
    <Animated.View pointerEvents="box-none" style={movingLayer}>
      {markers?.map(item => {
        const at = project(item.point, scale);
        return <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={item.name}
          onPress={item.onPress} style={[styles.marker, {
            left: at.x - left - 16, top: at.y - top - 32, padding: 3,
          }]}>
          <Icon name="map-marker" size={28} tint={color.danger} />
        </Pressable>;
      })}
    </Animated.View>
    </View>
    <View style={styles.controls}>
      <IconButton name="minus" label={t('Diminuir zoom')} onPress={() => setZoom(value => Math.max(5, value - 1))} />
      <IconButton name="plus" label={t('Aumentar zoom')} onPress={() => setZoom(value => Math.min(19, value + 1))} />
      <IconButton name="crosshairs-gps" label={t('Centralizar na cidade')} onPress={() => {
        setCenter(point ?? (city ? cityCenter(city) : { lat: -14.2, lng: -51.9 })); setZoom(markers ? 9 : city && hasCityCenter(city) ? initialZoom : 8);
      }} />
      <Text accessibilityRole="link" onPress={() => void Linking.openURL(attributionUrl).catch(() => undefined)}
        style={[ui.small, styles.attribution]}>{attribution}</Text>
    </View>
    {onChange && <Button variant="secondary" icon="map-marker-outline" onPress={() => onChange(center)}>{t('Marcar centro do mapa')}</Button>}
  </View>;
}

const styles = StyleSheet.create({
  group: { gap: 8 },
  map: { height: 246, overflow: 'hidden', position: 'relative', backgroundColor: color.light, borderRadius: 12,
    ...Platform.select({ web: { touchAction: 'none', userSelect: 'none' } }) },
  tile: { width: tile, height: tile, position: 'absolute' },
  crosshair: { position: 'absolute', top: '50%', left: '50%', marginTop: -11, marginLeft: -11 },
  marker: { position: 'absolute', backgroundColor: color.white, borderRadius: 15 },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  attribution: { flex: 1, textAlign: 'right', textDecorationLine: 'underline' },
});

