import { create } from 'zustand';

type Language = 'vi' | 'en';
const storageKey = 'unipass_admin_language';

function readLanguage(): Language {
  try {
    return localStorage.getItem(storageKey) === 'en' ? 'en' : 'vi';
  } catch {
    return 'vi';
  }
}

export const useLanguage = create<Language>(readLanguage);
export const currentLanguage = useLanguage.getState;

export function setLanguage(language: Language) {
  useLanguage.setState(language);
  try {
    localStorage.setItem(storageKey, language);
  } catch {
    // Keep the selection for this session if the browser blocks storage.
  }
}
