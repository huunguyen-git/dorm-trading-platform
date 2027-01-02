import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { useLanguagePreference, type Language } from './state';

const storageKey = 'unipass_language';

export async function restoreLanguage() {
  try {
    const saved = Platform.OS === 'web'
      ? localStorage.getItem(storageKey)
      : await SecureStore.getItemAsync(storageKey);
    // A selection made while storage was loading takes precedence.
    if (useLanguagePreference.getState() === null && (saved === 'en' || saved === 'vi')) {
      useLanguagePreference.setState(saved);
    }
  } catch {
    // Local storage can be unavailable. Keep the current language in memory.
  }
}

let writing = Promise.resolve();

export function setLanguage(language: Language) {
  useLanguagePreference.setState(language);
  // Serialize writes so a quick second selection also wins on the next launch.
  writing = writing.then(async () => {
    if (Platform.OS === 'web') localStorage.setItem(storageKey, language);
    else await SecureStore.setItemAsync(storageKey, language);
  }).catch(() => {
    // Changing the display language does not require persistent storage.
  });
  return writing;
}
