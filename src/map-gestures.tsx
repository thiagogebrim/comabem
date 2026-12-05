import { createContext, useState, type ComponentProps } from 'react';
import { ScrollView } from 'react-native';
import Animated from 'react-native-reanimated';

export const MapGestureContext = createContext<(dragging: boolean) => void>(() => {});

export function MapScrollView({ animated, scrollEnabled = true, ...props }: ComponentProps<typeof ScrollView> & { animated?: boolean }) {
  const [dragging, setDragging] = useState(false);
  const MapPageScrollView = animated ? Animated.ScrollView : ScrollView;
  return <MapGestureContext.Provider value={setDragging}>
    <MapPageScrollView {...props} scrollEnabled={scrollEnabled && !dragging} />
  </MapGestureContext.Provider>;
}
