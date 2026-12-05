import type { Category, Profile } from './circuito-api';

type LineupTile = { item: Profile; category: Category; photo?: string };

export function lineupTiles(lineup: readonly Profile[]): LineupTile[] {
  const firstAppearances: LineupTile[] = [];
  const repeats: LineupTile[] = [];
  const seen = new Set<string>();
  const ranked = [...lineup].sort((a, b) => (b.rating.average ?? 0) - (a.rating.average ?? 0));

  for (const item of ranked) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);

    const categories = [...new Set([item.category, ...(item.categories ?? [])])];
    const availablePhotos = [...(item.photos ?? []), ...(item.hero_photos ?? []), item.cover];
    const photos = [...new Set(availablePhotos.filter((photo): photo is string => !!photo))];

    for (const [index, category] of categories.entries()) {
      const cards = index === 0 ? firstAppearances : repeats;
      cards.push({ item, category, photo: photos[index] });
    }
  }

  return [...firstAppearances, ...repeats];
}
