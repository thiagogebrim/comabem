import { t } from './circuito-language';
import { useCallback, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { bentoRows } from './bento-grid';
import { api, type Kind, type PhotoAlbum } from './circuito-api';
import { NetworkState, usePagedResource } from './circuito-ui';
import { PhotoGallery, type GalleryPaging } from './gallery';
import { photoUri } from './model';
import { Button, color, Empty, ErrorText, Sheet, styles as ui } from './ui';

const coverPhotoCount = 3;
const rowsPerBatch = 8;

export function ProfilePhotoGrid({ photos, descriptions, cover = false, paging, openPhoto }: {
  photos: string[];
  descriptions?: string[];
  cover?: boolean;
  paging?: GalleryPaging;
  openPhoto?: (index: number) => void;
}) {
  const [selected, setSelected] = useState<number>();
  const [visibleRows, setVisibleRows] = useState(rowsPerBatch);
  if (!photos.length) return null;

  const items = (cover ? photos.slice(0, coverPhotoCount) : photos).map((photo, index) => ({ photo, index }));
  const rows = bentoRows(items, true);

  return <>
    <View style={[styles.grid, cover && styles.coverGrid]}>
      {rows.slice(0, visibleRows).map((row, rowIndex) => {
        const wide = row.length === 1;
        const largerColumn = Math.floor(rowIndex / 2) % 2;
        return <View key={row[0].index} style={[styles.row, cover && styles.coverRow, cover && wide && styles.coverLeadRow]}>
          {row.map(({ photo, index }, column) => {
            const large = !wide && column === largerColumn;
            const description = cover ? undefined : descriptions?.[index];
            const photoStyle = cover ? styles.coverPhoto : wide ? styles.widePhoto : large ? styles.largePhoto : styles.smallPhoto;
            return <Pressable key={index} accessibilityRole="button" accessibilityLabel={t('Ampliar foto {0} de {1}', index + 1, paging?.total ?? photos.length)}
              accessibilityHint={description || undefined} onPress={() => openPhoto ? openPhoto(index) : setSelected(index)}
              style={({ pressed }) => [styles.tile, large && styles.largeTile, cover && styles.coverTile, pressed && ui.pressed]}>
              <View style={[styles.photo, photoStyle]}>
                <Image source={{ uri: photoUri(photo) }} resizeMode="cover" style={styles.image} />
              </View>
              {!!description && <Text style={styles.description}>{description}</Text>}
            </Pressable>;
          })}
        </View>;
      })}
    </View>
    {!cover && (rows.length > visibleRows || !!paging && paging.total > photos.length) &&
      <Button variant="secondary" icon="image-multiple-outline" busy={paging?.busy} onPress={() => {
        if (rows.length > visibleRows) setVisibleRows(count => count + rowsPerBatch);
        else paging?.loadMore();
      }}>{t('Ver mais fotos')}</Button>}
    {paging?.error && <ErrorText>{paging.error}</ErrorText>}
    {selected !== undefined && selected < photos.length &&
      <PhotoGallery photos={photos} initialIndex={selected} close={() => setSelected(undefined)} paging={paging} />}
  </>;
}

export function ProfileAlbum({ kind, id, album, revision, viewer }: {
  kind: Kind; id: string; album: PhotoAlbum; revision: number; viewer?: { index: number; close: () => void };
}) {
  const load = useCallback(async (offset: number, signal: AbortSignal) => {
    const page = await api.profilePhotos(kind, id, album, offset, signal);
    return { ...page, more: offset + page.items.length < page.total };
  }, [album, id, kind]);
  const result = usePagedResource(load, revision);
  const photos = result.items?.map(item => item.photo);
  const network = <NetworkState {...result} retry={result.reload} />;
  if (viewer && !photos?.length) return <Sheet title={t('Galeria')} onClose={viewer.close}>
    {network}
    {photos?.length === 0 && <Text style={ui.body}>{t('Nenhuma foto publicada')}</Text>}
  </Sheet>;
  if (!photos) return network;
  if (!photos.length) return album === 'gallery' ? <Empty icon="image-multiple-outline" title={t('Nenhuma foto publicada')}
    body={kind === 'market' ? t('As fotos da feira aparecerão aqui.') : t('As fotos dos produtos aparecerão aqui.')} /> : null;
  const paging = { total: result.value?.total ?? photos.length, busy: result.moreBusy, error: result.moreError, loadMore: result.loadMore };
  if (viewer) return <PhotoGallery photos={photos} initialIndex={Math.min(viewer.index, photos.length - 1)} close={viewer.close} paging={paging} />;
  return <ProfilePhotoGrid photos={photos} descriptions={result.items?.map(item => item.description)} paging={paging} />;
}

const styles = StyleSheet.create({
  grid: { gap: 8, borderRadius: 14, backgroundColor: color.surfaceStrong },
  row: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1, minWidth: 0, borderRadius: 14, overflow: 'hidden', backgroundColor: color.surface },
  largeTile: { flex: 1.2 },
  photo: { width: '100%', overflow: 'hidden', backgroundColor: color.light },
  widePhoto: { aspectRatio: 2.1, maxHeight: 264 },
  smallPhoto: { aspectRatio: 1.4, maxHeight: 208 },
  largePhoto: { aspectRatio: 1.68, maxHeight: 208 },
  image: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
  description: { color: color.muted, fontSize: 14, lineHeight: 20, paddingHorizontal: 10, paddingVertical: 8 },
  coverGrid: { flex: 1, gap: 4, borderRadius: 0 },
  coverRow: { flex: 1, minHeight: 0, gap: 4 },
  coverLeadRow: { flex: 1.3 },
  coverTile: { borderRadius: 0 },
  coverPhoto: { flex: 1, minHeight: 0 },
});
