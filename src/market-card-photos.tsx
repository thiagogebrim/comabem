import { useCallback, useRef, useState, type ReactNode } from 'react';
import { FlatList, Image, Pressable, StyleSheet, Text, View, type FlatListProps } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { api, type Market, type MarketVendorPhoto } from './circuito-api';
import { t } from './circuito-language';
import { categoryIcons, NetworkState, useResource } from './circuito-ui';
import { photoUri } from './model';
import { color, Icon, IconButton, styles as ui } from './ui';

const viewabilityConfig = { itemVisiblePercentThreshold: 60 };
type PhotoVisibilityChange = NonNullable<FlatListProps<MarketVendorPhoto | null>['onViewableItemsChanged']>;

export function MarketCardPhotos({ market, loadedCover, onOpen, revision }: {
  market: Market; loadedCover?: string | null; onOpen: () => void; revision: number;
}) {
  const coverPhoto = market.hero_photos?.[0] || market.photos?.[0] || loadedCover || market.cover;
  const cover = <Pressable onPress={onOpen} accessible={false} focusable={false} style={styles.slide}>
    {coverPhoto ? <Image source={{ uri: photoUri(coverPhoto) }} resizeMode="cover" style={styles.image} /> :
      <Icon name={categoryIcons[market.category]} size={34} tint={color.green} />}
  </Pressable>;
  const dateId = market.vendor_photo_date_id;
  return <View style={styles.frame} accessibilityRole={dateId ? 'group' : undefined}
    accessibilityLabel={dateId ? t('Fotos de {0}', market.name) : undefined}>
    {dateId ? <VendorPhotoCarousel key={`${dateId}/${revision}`} marketId={market.id} dateId={dateId}
      cover={cover} onOpen={onOpen} /> : cover}
  </View>;
}

function VendorPhotoCarousel({ marketId, dateId, cover, onOpen }: {
  marketId: string; dateId: string; cover: ReactNode; onOpen: () => void;
}) {
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [index, setIndex] = useState(0);
  const [requested, setRequested] = useState(false);
  const list = useRef<FlatList<MarketVendorPhoto | null>>(null);
  const reducedMotion = useReducedMotion();
  const load = useCallback((signal: AbortSignal) => api.marketVendorPhotos(marketId, dateId, signal), [marketId, dateId]);
  const result = useResource(load, 0, requested);
  const photos = result.value;
  const slides = [null, ...(photos?.length ? photos : [null])];
  const onViewableItemsChanged = useCallback<PhotoVisibilityChange>(({ viewableItems }) => {
    const visible = viewableItems[0]?.index;
    if (visible == null) return;
    setIndex(visible);
    if (visible > 0) setRequested(true);
  }, []);

  function go(next: number) {
    if (next > 0) setRequested(true);
    list.current?.scrollToIndex({ index: next, animated: !reducedMotion });
  }

  return <View style={styles.fill} onLayout={event => {
    const { width, height } = event.nativeEvent.layout;
    if (width && height) setSize({ width, height });
  }}>
    {size ? <FlatList key={size.width} ref={list} data={slides} horizontal pagingEnabled directionalLockEnabled
      showsHorizontalScrollIndicator={false} style={styles.fill} initialScrollIndex={index}
      initialNumToRender={2} maxToRenderPerBatch={2} windowSize={3}
      getItemLayout={(_, position) => ({ index: position, length: size.width, offset: position * size.width })}
      keyExtractor={(item, position) => item?.id ?? (position === 0 ? 'market-cover' : 'vendor-photos')}
      viewabilityConfig={viewabilityConfig} onViewableItemsChanged={onViewableItemsChanged}
      renderItem={({ item, index: position }) => <View style={size} aria-hidden={position !== index}
        accessibilityElementsHidden={position !== index} importantForAccessibility={position === index ? 'auto' : 'no-hide-descendants'}>
        {position === 0 ? cover : item ? <Pressable onPress={onOpen} accessible={false} focusable={false} style={styles.slide}>
          <Image source={{ uri: photoUri(item.photo) }} resizeMode="cover" style={styles.image} />
          <Text numberOfLines={2} style={styles.vendorName}>{item.name}</Text>
        </Pressable> : <View style={[styles.slide, styles.status]}>
          <NetworkState loading={!requested || result.loading} error={result.error} retry={result.reload} />
          {photos?.length === 0 && <Text style={ui.body}>{t('Nenhuma foto de expositor disponível nesta data.')}</Text>}
        </View>}
      </View>} /> : cover}
    {!!size && index > 0 && <View style={[styles.arrow, styles.previous]}>
      <IconButton name="chevron-left" label={t('Foto anterior')} onPress={() => go(index - 1)} />
    </View>}
    {!!size && index < slides.length - 1 && <View style={[styles.arrow, styles.next]}>
      <IconButton name="chevron-right" label={t('Próxima foto')} onPress={() => go(index + 1)} />
    </View>}
    {!!photos?.length && <Text style={styles.counter} accessibilityLiveRegion="polite"
      accessibilityLabel={t('Foto {0} de {1}', index + 1, slides.length)}>{index + 1}/{slides.length}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  frame: { width: '100%', aspectRatio: 2.1, maxHeight: 264, borderTopLeftRadius: 21, borderTopRightRadius: 21,
    backgroundColor: color.light, overflow: 'hidden' },
  fill: { flex: 1 },
  slide: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  image: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
  arrow: { position: 'absolute', top: '50%', marginTop: -22 },
  previous: { left: 8 },
  next: { right: 8 },
  status: { backgroundColor: color.white, gap: 6, paddingHorizontal: 58, paddingVertical: 6 },
  vendorName: { position: 'absolute', bottom: 8, left: 8, maxWidth: '90%', paddingHorizontal: 10, paddingVertical: 5,
    borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.70)', color: color.white, fontSize: 13, fontWeight: '700' },
  counter: { position: 'absolute', top: 8, right: 8, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4,
    backgroundColor: 'rgba(0,0,0,0.70)', color: color.white, fontSize: 12, fontWeight: '700' },
});
