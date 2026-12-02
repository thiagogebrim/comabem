const androidPreview = process.env.EAS_BUILD_PROFILE === 'preview' && process.env.EAS_BUILD_PLATFORM === 'android';
if (androidPreview || process.env.EAS_BUILD_PROFILE === 'beta' || process.argv.includes('--web')) {
  const required = [
    'EXPO_PUBLIC_CIRCUITO_SUPABASE_URL', 'EXPO_PUBLIC_CIRCUITO_SUPABASE_PUBLISHABLE_KEY',
  ];
  const missing = required.filter(key => !process.env[key]?.trim());
  const key = process.env.EXPO_PUBLIC_CIRCUITO_SUPABASE_PUBLISHABLE_KEY ?? '';
  if (key && !key.startsWith('sb_publishable_')) missing.push('use a Supabase publishable key');
  const url = process.env.EXPO_PUBLIC_CIRCUITO_SUPABASE_URL ?? '';
  if (url && !url.startsWith('https://')) missing.push('use an HTTPS Supabase URL');
  if (androidPreview && process.env.EXPO_PUBLIC_CIRCUITO_GUEST_PREVIEW === '1') {
    missing.push('disable the guest-only preview for the Android APK');
  }
  if (missing.length) throw new Error('Complete the hosted build environment: ' + missing.join(', '));
}

