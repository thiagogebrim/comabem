import { createContext, useState, type ComponentProps } from 'react';
import { ScrollView } from 'react-native';

export const MapGestureContext = createContext<(dragging: boolean) => void>(() => {});

export function MapScrollView({ scrollEnabled = true, ...props }: ComponentProps<typeof ScrollView>) {
  const [dragging, setDragging] = useState(false);
  return <MapGestureContext.Provider value={setDragging}>
    <ScrollView {...props} scrollEnabled={scrollEnabled && !dragging} />
  </MapGestureContext.Provider>;
}
