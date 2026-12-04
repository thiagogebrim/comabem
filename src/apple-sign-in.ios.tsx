import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AppleAuthenticationButton,
  AppleAuthenticationButtonStyle,
  AppleAuthenticationButtonType,
  AppleAuthenticationScope,
  isAvailableAsync,
  signInAsync,
} from 'expo-apple-authentication';
import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { AppleSignInButtonProps } from './apple-sign-in';

export function AppleSignInButton({ onPress, disabled }: AppleSignInButtonProps) {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let mounted = true;
    void isAvailableAsync().then(result => {
      if (mounted) setAvailable(result);
    }).catch(() => {});
    return () => { mounted = false; };
  }, []);

  if (!available) return null;
  return <View pointerEvents={disabled ? 'none' : 'auto'} accessibilityState={{ disabled }}>
    <AppleAuthenticationButton
      buttonType={AppleAuthenticationButtonType.CONTINUE}
      buttonStyle={AppleAuthenticationButtonStyle.BLACK}
      cornerRadius={24}
      style={{ height: 48, width: '100%' }}
      onPress={onPress}
    />
  </View>;
}

export async function startAppleSignIn(client: SupabaseClient) {
  if (!await isAvailableAsync()) throw new Error('apple_sign_in_unavailable');
  const nonce = randomUUID();
  const hashedNonce = await digestStringAsync(CryptoDigestAlgorithm.SHA256, nonce);
  const credential = await signInAsync({
    requestedScopes: [AppleAuthenticationScope.EMAIL],
    nonce: hashedNonce,
  }).catch((error: unknown) => {
    const canceled = typeof error === 'object' && error !== null && 'code' in error &&
      error.code === 'ERR_REQUEST_CANCELED';
    throw new Error(canceled ? 'apple_sign_in_canceled' : 'apple_sign_in_failed');
  });

  if (!credential.identityToken || !credential.authorizationCode) throw new Error('apple_sign_in_failed');
  const { error } = await client.auth.signInWithIdToken({
    provider: 'apple', token: credential.identityToken, nonce,
  });
  if (error) throw new Error('apple_sign_in_failed');

  // Keep an authorization on the server so account deletion can also revoke Apple's access.
  const { error: authorizationError } = await client.functions.invoke('apple-authorization', {
    body: { code: credential.authorizationCode },
  });
  if (authorizationError) {
    await client.auth.signOut({ scope: 'local' });
    throw new Error('apple_sign_in_failed');
  }
}
