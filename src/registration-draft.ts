import type { Category, VendorSubcategories } from './circuito-api';
import type { MarketScheduleDraft } from './market-schedule-form';
import type { City, Point } from './model';

export type RegistrationStep = 'identity' | 'details' | 'schedule' | 'photos' | 'review';

export type RegistrationDraft = {
  name: string; ownerName: string; phone: string; instagram: string; description: string;
  categories: Category[]; subcategories: VendorSubcategories; city?: City; address: string; point: Point | null;
  schedule: MarketScheduleDraft; step: RegistrationStep; returnToReview: boolean; productDescriptions: string[];
};

export type RegistrationPhotos = { photos: string[]; heroPhotos: string[]; avatar: string | null };

const prefix = 'comabem.registration.';
const photoStore = 'registration-photos';

function photoKey(key: string) {
  let session = window.sessionStorage.getItem(prefix + 'session');
  if (!session) {
    session = Math.random().toString(36).slice(2);
    window.sessionStorage.setItem(prefix + 'session', session);
  }
  return session + '/' + key;
}

let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('comabem-local', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(photoStore);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Registration storage is busy'));
    request.onsuccess = () => resolve(request.result);
  }).catch(error => {
    database = undefined;
    throw error;
  });
  return database;
}

async function photoRequest<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(photoStore, mode);
    const request = action(transaction.objectStore(photoStore));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = transaction.onerror = () => reject(transaction.error);
  });
}

export async function loadRegistrationDraft(key: string) {
  try {
    const stored = window.sessionStorage.getItem(prefix + key);
    if (!stored) return;
    const draft = JSON.parse(stored) as RegistrationDraft;
    const photos = await photoRequest<RegistrationPhotos | undefined>('readonly', store => store.get(photoKey(key))).catch(() => undefined);
    return { draft, photos };
  } catch {
    return;
  }
}

export async function saveRegistrationDraft(key: string, draft: RegistrationDraft) {
  try {
    window.sessionStorage.setItem(prefix + key, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export async function saveRegistrationPhotos(key: string, photos: RegistrationPhotos) {
  try {
    await photoRequest<IDBValidKey>('readwrite', store => store.put(photos, photoKey(key)));
    return true;
  } catch {
    return false;
  }
}

export function clearRegistrationDraft(key: string) {
  try { window.sessionStorage.removeItem(prefix + key); } catch { /* Storage can be disabled. */ }
  void photoRequest('readwrite', store => store.delete(photoKey(key))).catch(() => {});
}
