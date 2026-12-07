import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useAnimatedReaction, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { api, errorMessage } from './circuito-api';

export const PageScrollContext = createContext<{ offset: SharedValue<number>; height: SharedValue<number> } | null>(null);

const batchSize = 8;
const coverCacheSize = 32;
const emptyCovers = new Map<string, string | null>();
type CoverLayout = { y: number; height: number };
type CoverFrame = CoverLayout & { coverId: string };

export function useCoverWindow(onChange: (ids: string) => void) {
  const viewport = useContext(PageScrollContext);
  const listTop = useSharedValue<number | null>(null);
  const frames = useSharedValue<Record<string, CoverFrame>>({});

  useAnimatedReaction(() => {
    const y = listTop.get();
    const height = viewport?.height.get() ?? 0;
    if (y == null || !height) return '';
    const offset = viewport?.offset.get() ?? 0;
    const start = offset - height * 0.25;
    const end = offset + height * 1.75;
    const ids = new Set<string>();
    const layouts = frames.get();
    for (const id in layouts) {
      const frame = layouts[id];
      const top = y + frame.y;
      if (top < end && top + frame.height > start) ids.add(frame.coverId);
      if (ids.size === coverCacheSize) break;
    }
    return Array.from(ids).join(',');
  }, (ids, previous) => {
    if (ids !== previous) scheduleOnRN(onChange, ids);
  });

  const setListTop = useCallback((y: number) => listTop.set(y), [listTop]);
  const setFrame = useCallback((id: string, { y, height }: CoverLayout, coverId = id) => {
    frames.modify(current => {
      'worklet';
      current[id] = { y, height, coverId };
      return current;
    });
  }, [frames]);
  return { setListTop, setFrame };
}

export function useMarketCovers(windowIds: string, revision: number, load = api.marketCovers) {
  const [result, setResult] = useState<{ revision: number; covers: ReadonlyMap<string, string | null> }>();
  const [failure, setFailure] = useState<{ revision: number; batch: string; error: string }>();
  const covers = result?.revision === revision ? result.covers : emptyCovers;
  const batch = windowIds.split(',').filter(id => id && !covers.has(id)).slice(0, batchSize).join(',');
  const error = failure?.revision === revision && failure.batch === batch ? failure.error : undefined;

  useEffect(() => {
    if (!batch || error) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const ids = batch.split(',');
      load(ids, controller.signal).then(photos => {
        if (controller.signal.aborted) return;
        setResult(previous => {
          const next = new Map(previous?.revision === revision ? previous.covers : undefined);
          for (const id of ids) next.set(id, photos[id] ?? null);
          const visible = new Set(windowIds.split(','));
          for (const id of next.keys()) {
            if (next.size <= coverCacheSize) break;
            if (!visible.has(id)) next.delete(id);
          }
          return { revision, covers: next };
        });
      }).catch(failure => {
        if (!controller.signal.aborted) setFailure({ revision, batch, error: errorMessage(failure) });
      });
    }, 50);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [batch, error, load, revision, windowIds]);

  return { covers, error, retry: () => setFailure(undefined) };
}
