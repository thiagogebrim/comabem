import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import english from './circuito-en.json';

export type Language = 'pt-BR' | 'en';
const preferenceKey = 'comabem.language';
const translations: Readonly<Partial<Record<string, string>>> = english;
const listeners = new Set<() => void>();
let language: Language = 'pt-BR';

export function accountLanguage(value: unknown): Language {
  return value === 'en' ? 'en' : 'pt-BR';
}

export async function loadLanguagePreference(): Promise<Language | null> {
  const saved = await AsyncStorage.getItem(preferenceKey).catch(() => null);
  return saved === 'pt-BR' || saved === 'en' ? saved : null;
}

export async function saveLanguagePreference(value: Language) {
  await AsyncStorage.setItem(preferenceKey, value);
}

export function setLanguage(next: Language) {
  if (language === next) return;
  language = next;
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const getLanguage = () => language;

export function useLanguage() {
  return useSyncExternalStore(subscribe, getLanguage, getLanguage);
}

export function locale() {
  return language === 'en' ? 'en-US' : 'pt-BR';
}

const kilometersPerMile = 1.609344;
const metricMarketRadii = [10, 25, 50, 100, 200];
const imperialMarketRadii = [5, 10, 25, 50, 100].map(miles => Math.round(miles * kilometersPerMile));

export function marketRadii(inLanguage = language): readonly number[] {
  return inLanguage === 'en' ? imperialMarketRadii : metricMarketRadii;
}

export function defaultMarketRadius(inLanguage = language) {
  return marketRadii(inLanguage)[2];
}

export function displayDistance(kilometers: number, maximumFractionDigits = 1) {
  const inMiles = language === 'en';
  const distance = inMiles ? kilometers / kilometersPerMile : kilometers;
  return distance.toLocaleString(locale(), { maximumFractionDigits }) + (inMiles ? ' mi' : ' km');
}

export function displayDate(iso: string | null) {
  if (!iso) return '';
  const [year, month, day] = iso.split('-');
  return language === 'en' ? `${month}/${day}/${year}` : `${day}/${month}/${year}`;
}

export function t(message: string, ...values: (string | number)[]) {
  const translation = language === 'en' && Object.hasOwn(translations, message) ? translations[message] : undefined;
  return (translation ?? message).replace(/\{(\d+)\}/g, (placeholder, index: string) =>
    String(values[Number(index)] ?? placeholder));
}
