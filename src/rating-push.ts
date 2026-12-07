import type { Language } from './circuito-language';

export const ratingPushAvailable = false;
export async function isRatingPushEnabled(_recipient: string): Promise<boolean> { return false; }
export async function enableRatingPush(_recipient: string, _language: Language): Promise<boolean> { return false; }
export async function disableRatingPush(_recipient: string): Promise<void> {}
export function observeRatingPush(
  _recipient: string, _language: Language, _onOpen: (id: string) => void, _onReceive: () => void,
): () => void { return () => {}; }
