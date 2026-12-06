import { lazy, Suspense, useEffect, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, View } from 'react-native';

const App = lazy(() => import('../App'));

export default function AndroidStartup() {
  const [showApp, setShowApp] = useState(false);

  useEffect(() => {
    let nextFrame: number | undefined;
    // Let Android draw the loading screen before Metro evaluates the app modules.
    const firstFrame = requestAnimationFrame(() => {
      nextFrame = requestAnimationFrame(() => setShowApp(true));
    });
    return () => {
      cancelAnimationFrame(firstFrame);
      if (nextFrame !== undefined) cancelAnimationFrame(nextFrame);
    };
  }, []);

  const loading = <View style={styles.screen} accessibilityRole="progressbar" accessibilityLabel="ComaBem">
    <Image source={require('../assets/comabem-logo.png')} style={styles.logo} resizeMode="contain" accessible={false} />
    <ActivityIndicator size="large" color="#2A633C" />
  </View>;

  return <Suspense fallback={loading}>{showApp ? <App /> : loading}</Suspense>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20, backgroundColor: '#FBF4E0' },
  logo: { width: 140, height: 140 },
});
