import { create } from 'zustand';

export const languages = ['vi', 'en'] as const;
export type Language = typeof languages[number];
export const languageNames: Record<Language, string> = { vi: 'Tiếng Việt', en: 'English' };

// null distinguishes initial startup from an explicit choice of Vietnamese.
export const useLanguagePreference = create<Language | null>(() => null);

export function useLanguage(): Language {
  return useLanguagePreference() ?? 'vi';
}

export function currentLanguage(): Language {
  return useLanguagePreference.getState() ?? 'vi';
}
