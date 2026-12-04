import type { SupabaseClient } from '@supabase/supabase-js';
import type { FC } from 'react';

export type AppleSignInButtonProps = { onPress: () => void; disabled: boolean };

export const AppleSignInButton: FC<AppleSignInButtonProps> = () => null;

export const startAppleSignIn: (client: SupabaseClient) => Promise<void> = async () => {
  throw new Error('apple_sign_in_unavailable');
};
