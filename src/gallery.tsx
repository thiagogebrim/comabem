import { t } from './circuito-language';
import { useRef, useState } from 'react';
import { FlatList, Image, Modal, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { photoUri } from './model';
import { IconButton, styles as ui } from './ui';

export type GalleryPaging = { total: number; busy: boolean; error?: string; loadMore: () => void };

export function PhotoGallery({ photos, initialIndex, close, paging }: {
  photos: string[]; initialIndex: number; close: () => void; paging?: GalleryPaging;
}) {
  const { width, height } = useWindowDimensions();
  const [index, setIndex] = useState(initialIndex);
  const list = useRef<FlatList<string>>(null);
  function go(next: number) {
    setIndex(next);
    list.current?.scrollToIndex({ index: next, animated: true });
  }
  return <Modal visible animationType="fade" onRequestClose={close} presentationStyle="fullScreen">
    <SafeAreaView style={{ flex: 1, backgroundColor: '#111' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12 }}>
        <Text accessibilityLiveRegion="polite" style={[ui.body, { color: '#fff' }]}>{t('Foto {0} de {1}', index + 1, paging?.total ?? photos.length)}</Text>
        <IconButton name="close" label={t('Fechar galeria')} onPress={close} />
      </View>
      <FlatList key={width} ref={list} data={photos} horizontal pagingEnabled initialScrollIndex={index}
        style={{ flex: 1 }} showsHorizontalScrollIndicator={false} keyExtractor={(_, i) => String(i)}
        getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
        onMomentumScrollEnd={event => {
          const next = Math.max(0, Math.min(photos.length - 1, Math.round(event.nativeEvent.contentOffset.x / width)));
          setIndex(next);
          if (paging && paging.total > photos.length && !paging.busy && !paging.error && next >= photos.length - 2) paging.loadMore();
        }}
        renderItem={({ item, index: photoIndex }) => <View style={{ width, height: Math.max(160, height - 180), justifyContent: 'center' }}>
          <Image accessibilityLabel={t('Foto ') + (photoIndex + 1)} source={{ uri: photoUri(item) }} resizeMode="contain" style={{ width: '100%', height: '100%' }} />
        </View>} />
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 20, padding: 16 }}>
        <IconButton name="chevron-left" label={t('Foto anterior')} disabled={index === 0} onPress={() => go(index - 1)} />
        <IconButton name="chevron-right" label={t('Próxima foto')}
          disabled={index === photos.length - 1 && (!paging || paging.busy || photos.length >= paging.total)}
          onPress={() => {
            if (index < photos.length - 1) {
              go(index + 1);
              if (paging && !paging.busy && !paging.error && paging.total > photos.length && index >= photos.length - 3) paging.loadMore();
            } else paging?.loadMore();
          }} />
      </View>
      {paging?.error && <Text accessibilityLiveRegion="polite" style={[ui.body, { color: '#fff', padding: 12 }]}>{paging.error}</Text>}
    </SafeAreaView>
  </Modal>;
}
