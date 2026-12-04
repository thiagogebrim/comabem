import { t } from './circuito-language';
import { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { bentoRows } from './bento-grid';
import { PhotoGallery } from './gallery';
import { photoUri } from './model';
import { Button, color, styles as ui } from './ui';

const coverPhotoCount = 3;
const rowsPerBatch = 8;

export function ProfilePhotoGrid({ photos, descriptions, cover = false }: {
  photos: string[];
  descriptions?: string[];
  cover?: boolean;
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
            return <Pressable key={index} accessibilityRole="button" accessibilityLabel={t('Ampliar foto {0} de {1}', index + 1, photos.length)}
              accessibilityHint={description || undefined} onPress={() => setSelected(index)}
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
    {!cover && rows.length > visibleRows && <Button variant="secondary" icon="image-multiple-outline"
      onPress={() => setVisibleRows(count => count + rowsPerBatch)}>{t('Ver mais fotos')}</Button>}
    {selected !== undefined && selected < photos.length &&
      <PhotoGallery photos={photos} initialIndex={selected} close={() => setSelected(undefined)} />}
  </>;
}

const styles = StyleSheet.create({
  grid: { gap: 8 },
  row: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1, minWidth: 0, borderRadius: 14, overflow: 'hidden', backgroundColor: color.white },
  largeTile: { flex: 1.2 },
  photo: { width: '100%', overflow: 'hidden', backgroundColor: color.light },
  widePhoto: { aspectRatio: 2.1, maxHeight: 264 },
  smallPhoto: { aspectRatio: 1.4, maxHeight: 208 },
  largePhoto: { aspectRatio: 1.68, maxHeight: 208 },
  image: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
  description: { color: color.muted, fontSize: 14, lineHeight: 20, paddingHorizontal: 10, paddingVertical: 8 },
  coverGrid: { flex: 1, gap: 4, backgroundColor: color.paper },
  coverRow: { flex: 1, minHeight: 0, gap: 4 },
  coverLeadRow: { flex: 1.3 },
  coverTile: { borderRadius: 0 },
  coverPhoto: { flex: 1, minHeight: 0 },
});
