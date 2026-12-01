if (process.env.EAS_BUILD_PROFILE === 'beta' || process.argv.includes('--web')) {
  const required = [
    'EXPO_PUBLIC_CIRCUITO_SUPABASE_URL', 'EXPO_PUBLIC_CIRCUITO_SUPABASE_PUBLISHABLE_KEY',
  ];
  const missing = required.filter(key => !process.env[key]?.trim());
  const key = process.env.EXPO_PUBLIC_CIRCUITO_SUPABASE_PUBLISHABLE_KEY ?? '';
  if (key && !key.startsWith('sb_publishable_')) missing.push('use a Supabase publishable key');
  const url = process.env.EXPO_PUBLIC_CIRCUITO_SUPABASE_URL ?? '';
  if (url && !url.startsWith('https://')) missing.push('use an HTTPS Supabase URL');
  if (missing.length) throw new Error('Complete the beta environment: ' + missing.join(', '));
}

