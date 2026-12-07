import { createContext, useState, type ComponentProps } from 'react';
import { Platform, ScrollView } from 'react-native';
import Animated from 'react-native-reanimated';

export const MapGestureContext = createContext<(dragging: boolean) => void>(() => {});

export function MapScrollView({ animated, scrollEnabled = true, keyboardShouldPersistTaps = 'handled', ...props }: ComponentProps<typeof ScrollView> & { animated?: boolean }) {
  const [dragging, setDragging] = useState(false);
  const MapPageScrollView = animated ? Animated.ScrollView : ScrollView;
  return <MapGestureContext.Provider value={setDragging}>
    <MapPageScrollView automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
      keyboardShouldPersistTaps={keyboardShouldPersistTaps} {...props} scrollEnabled={scrollEnabled && !dragging} />
  </MapGestureContext.Provider>;
}
