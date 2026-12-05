import type { Category, Profile } from './circuito-api';

type LineupTile = { item: Profile; category: Category; photo?: string };

export function rankLineupVendors(lineup: readonly Profile[]): Profile[] {
  const ranked = [...lineup].sort((a, b) => b.rating.count - a.rating.count ||
    (b.rating.average ?? 0) - (a.rating.average ?? 0));
  const unique = new Map<string, Profile>();
  for (const item of ranked) {
    if (!unique.has(item.id)) unique.set(item.id, item);
  }
  return [...unique.values()];
}

export function lineupTiles(lineup: readonly Profile[], includeRepeats = true): LineupTile[] {
  const firstAppearances: LineupTile[] = [];
  const repeats: LineupTile[] = [];

  for (const item of rankLineupVendors(lineup)) {
    const categories = includeRepeats ? [...new Set([item.category, ...(item.categories ?? [])])] : [item.category];
    const availablePhotos = [...(item.photos ?? []), ...(item.hero_photos ?? []), item.cover];
    const photos = [...new Set(availablePhotos.filter((photo): photo is string => !!photo))];

    for (const [index, category] of categories.entries()) {
      const cards = index === 0 ? firstAppearances : repeats;
      cards.push({ item, category, photo: photos[index] });
    }
  }

  return [...firstAppearances, ...repeats];
}
