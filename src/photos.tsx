import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Platform, StyleSheet, Text, View } from 'react-native';
import { api } from './api';
import { errorMessage, photoUri } from './model';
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

export async function makeAvatar(uri: string) {
  try { return await compressJpeg(uri, 144, 16384); }
  catch { throw new Error('invalid_avatar'); }
}

export async function chooseAvatar() {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'] });
  return result.canceled ? null : makeAvatar(result.assets[0].uri);
}

export function PhotoField({ photos, onChange, onWorking, profile = false, title, hint, addLabel = 'Adicionar fotos',
  disabled = false, maxPhotos = 10, showPreviews = true }: {
  photos: string[]; onChange: (value: string[]) => void; onWorking: (busy: boolean) => void; profile?: boolean;
  title?: string; hint?: string; addLabel?: string; disabled?: boolean; maxPhotos?: number; showPreviews?: boolean;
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
  return <View style={profile ? ui.field : styles.adPhotos}>
    <SectionHeading>
      {title ?? (profile ? 'Fotos do serviço' : 'Fotos do anúncio')}
    </SectionHeading>
    <Text style={ui.small}>{hint ?? (profile ? 'Adicione até três fotos do seu serviço para reutilizar nos anúncios.' :
      'Você pode adicionar ou remover fotos deste anúncio. O limite é de três fotos.')}</Text>
    {showPreviews && <View style={styles.previews}>
      {photos.map((photo, index) => <View key={index} style={styles.preview}>
        <Image accessibilityLabel={'Foto ' + (index + 1)} style={styles.thumb} source={{ uri: photoUri(photo) }} />
        {profile ? <IconButton name="close" label={'Remover foto ' + (index + 1)}
          disabled={busy || disabled} onPress={() => onChange(photos.filter((_, position) => position !== index))} />
          : <Button variant="danger" disabled={busy || disabled}
            onPress={() => onChange(photos.filter((_, position) => position !== index))}>
            {'Remover foto ' + (index + 1)}
          </Button>}
      </View>)}
    </View>}
    {photos.length < maxPhotos && <Button variant="secondary" icon="image-plus" busy={busy} disabled={disabled} onPress={() => void choose()}>{addLabel}</Button>}
    <ErrorText>{error}</ErrorText>
  </View>;
}

export function useListingPhotos(id: string, count: number) { return usePhotos(id, count, api.photos); }
export function useBusinessProfilePhotos(id: string, count: number) { return usePhotos(id, count, api.businessProfilePhotos); }
export function useProfilePhotos(id: string, count: number) { return usePhotos(id, count, api.profilePhotos); }

export function useServiceCardPhotos(profileId: string, mediaId = '', count = 0) {
  const load = useCallback((id: string) => api.serviceCardPhotos(profileId, id), [profileId]);
  return usePhotos(mediaId, count, load);
}

function usePhotos(id: string, count: number, load: (id: string) => Promise<string[]>) {
  const [result, setResult] = useState<{ key: string; photos?: string[]; error?: string }>();
  const [attempt, setAttempt] = useState(0);
  const key = id + '/' + count + '/' + attempt;
  useEffect(() => {
    if (!count) return;
    let active = true;
    load(id).then(photos => { if (active) setResult({ key, photos }); })
      .catch(error => { if (active) setResult({ key, error: errorMessage(error) }); });
    return () => { active = false; };
  }, [count, id, key, load]);
  return {
    photos: count === 0 ? [] : result?.key === key ? result.photos : undefined,
    error: result?.key === key ? result.error : undefined,
    retry: () => setAttempt(value => value + 1),
  };
}

export function ListingGallery({ id, count }: { id: string; count: number }) {
  const { photos, error, retry } = useListingPhotos(id, count);
  if (!count) return null;
  return <View style={ui.field}>
    <Text style={ui.sectionTitle}>Fotos do anúncio</Text>
    {!photos && !error && <ActivityIndicator color={color.green} />}
    {error && <><ErrorText>{error}</ErrorText><Button variant="secondary" onPress={retry}>Recarregar fotos</Button></>}
    {photos?.map((photo, index) =>
      <Image key={index} source={{ uri: photoUri(photo) }} accessibilityLabel={'Foto ' + (index + 1) + ' do anúncio'}
        resizeMode="contain" style={styles.gallery} />)}
  </View>;
}

const styles = StyleSheet.create({
  adPhotos: { ...ui.field, backgroundColor: color.white, borderColor: color.border, borderWidth: 1, borderRadius: 16, padding: 14 },
  previews: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  preview: { alignItems: 'center', gap: 6 },
  thumb: { height: 86, width: 86, borderRadius: 10, backgroundColor: color.light },
  gallery: { width: '100%', height: 220, borderRadius: 14, backgroundColor: color.light },
});

