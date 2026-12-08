import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { t } from './circuito-language';
import { PhotoGallery } from './gallery';
import { photoUri } from './model';
import { Button, color, ErrorText, IconButton, SectionHeading, styles as ui } from './ui';

async function compressJpeg(uri: string, size: number, maxBase64Length: number) {
  const context = ImageManipulator.manipulate(uri, { maxWidth: size, maxHeight: size });
  try {
    const image = await context.renderAsync();
    try {
      for (const quality of [0.77, 0.54, 0.34]) {
        const result = await image.saveAsync({ format: SaveFormat.JPEG, compress: quality, base64: true });
        if (Platform.OS === 'web' && result.uri.startsWith('blob:')) URL.revokeObjectURL(result.uri);
        if (result.base64 && result.base64.length <= maxBase64Length) return result.base64;
      }
      throw new Error('invalid_photos');
    } finally {
      image.release();
    }
  } finally {
    context.release();
    if (Platform.OS === 'web' && uri.startsWith('blob:')) URL.revokeObjectURL(uri);
  }
}

async function makeAvatar(uri: string) {
  try { return await compressJpeg(uri, 144, 16384); }
  catch { throw new Error('invalid_avatar'); }
}

export async function chooseAvatar() {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'] });
  return result.canceled ? null : makeAvatar(result.assets[0].uri);
}

export async function chooseReviewPhoto() {
  try {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'] });
    return result.canceled ? null : await compressJpeg(result.assets[0].uri, 640, 98304);
  } catch {
    throw new Error('invalid_review_photo');
  }
}

export function ReviewPhoto({ photo }: { photo: string }) {
  const [viewing, setViewing] = useState(false);
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={t('Abrir foto da avaliação')}
      onPress={() => setViewing(true)} style={({ pressed }) => [styles.reviewPhoto, pressed && ui.pressed]}>
      <Image accessible={false} resizeMode="cover" source={{ uri: photoUri(photo) }} style={styles.thumb} />
    </Pressable>
    {viewing && <PhotoGallery photos={[photo]} initialIndex={0} close={() => setViewing(false)} />}
  </>;
}

export function PhotoField({ photos, onChange, onWorking, title, hint, addLabel = 'Adicionar fotos',
  disabled = false, maxPhotos = 10, showPreviews = true }: {
  photos: string[]; onChange: (value: string[]) => void; onWorking: (busy: boolean) => void;
  title: string; hint: string; addLabel?: string; disabled?: boolean; maxPhotos?: number; showPreviews?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function choose() {
    setBusy(true);
    onWorking(true);
    setError('');
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: maxPhotos - photos.length,
      });
      if (!result.canceled) {
        const images: string[] = [];
        for (const asset of result.assets.slice(0, maxPhotos - photos.length)) images.push(await compressJpeg(asset.uri, 960, 524288));
        onChange([...photos, ...images]);
      }
    } catch {
      setError('Não foi possível preparar a foto. Tente selecionar outra imagem.');
    } finally {
      setBusy(false);
      onWorking(false);
    }
  }
  return <View style={ui.field}>
    <SectionHeading>{title}</SectionHeading>
    <Text style={ui.small}>{hint}</Text>
    {showPreviews && <View style={styles.previews}>
      {photos.map((photo, index) => <View key={index} style={styles.preview}>
        <Image accessibilityLabel={'Foto ' + (index + 1)} style={styles.thumb} source={{ uri: photoUri(photo) }} />
        <IconButton name="close" label={'Remover foto ' + (index + 1)}
          disabled={busy || disabled} onPress={() => onChange(photos.filter((_, position) => position !== index))} />
      </View>)}
    </View>}
    {photos.length < maxPhotos && <Button variant="secondary" icon="image-plus" busy={busy} disabled={disabled} onPress={() => void choose()}>{addLabel}</Button>}
    <ErrorText>{error}</ErrorText>
  </View>;
}

const styles = StyleSheet.create({
  reviewPhoto: { alignSelf: 'flex-start' },
  previews: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  preview: { alignItems: 'center', gap: 6 },
  thumb: { height: 86, width: 86, borderRadius: 10, backgroundColor: color.light },
});

