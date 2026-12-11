import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text } from 'react-native';
import { t } from './circuito-language';
import { inviteToken } from './roster-invite-links';
import { Button, color, ErrorText, Field, styles as ui } from './ui';

const barcodeScannerSettings = { barcodeTypes: ['qr' as const] };

export function InviteScanner({ focused, onOpen }: { focused: boolean; onOpen: (token: string) => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const hasOpened = useRef(false);

  async function startCamera() {
    setRequesting(true);
    setError('');
    try {
      if (permission?.granted || (permission?.canAskAgain !== false && (await requestPermission()).granted)) {
        setScanning(true);
      } else {
        setError(t('Permita o acesso à câmera nos ajustes ou cole o link do convite.'));
      }
    } catch {
      setError(t('Não foi possível abrir a câmera. Você pode colar o link do convite.'));
    } finally {
      setRequesting(false);
    }
  }

  function openInvite(value: string) {
    if (!focused || hasOpened.current) return;
    const token = inviteToken(value.trim());
    if (!token) {
      setError(t('Use um QR code ou link de convite do ComaBem.'));
      return;
    }
    hasOpened.current = true;
    setScanning(false);
    Keyboard.dismiss();
    onOpen(token);
  }

  return <>
    {focused && scanning ? <>
      <Text style={ui.body}>{t('Aponte a câmera para o QR code do convite.')}</Text>
      <CameraView facing="back" barcodeScannerSettings={barcodeScannerSettings}
        onBarcodeScanned={({ data }) => openInvite(data)}
        onMountError={() => {
          setScanning(false);
          setError(t('Não foi possível abrir a câmera. Você pode colar o link do convite.'));
        }}
        style={styles.preview} />
      <Button variant="secondary" onPress={() => { setScanning(false); setError(''); }}>{t('Fechar câmera')}</Button>
    </> : <Button icon="camera-plus-outline" busy={requesting} onPress={() => void startCamera()}>{t('Abrir câmera')}</Button>}
    <Field icon="link" label={t('Cole o link do convite')} value={link} autoCapitalize="none" autoCorrect={false}
      keyboardType="url" returnKeyType="go" onChangeText={value => { setLink(value); setError(''); }}
      onSubmitEditing={() => { if (link.trim()) openInvite(link); }} />
    <Button variant="secondary" disabled={!link.trim()} onPress={() => openInvite(link)}>{t('Abrir convite')}</Button>
    <ErrorText>{error}</ErrorText>
  </>;
}

const styles = StyleSheet.create({
  preview: { height: 280, borderRadius: 18, overflow: 'hidden', backgroundColor: color.ink },
});
