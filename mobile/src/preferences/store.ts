import { translate } from '../i18n';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import { useDiscovery } from '../listings/discoveryStore';

const PREFERENCES_STORAGE_KEY = 'dorm_user_preferences_v1';

export interface CampusZoneOption {
  code: string | null;
  label: string;
}

export const CAMPUS_ZONE_OPTIONS: CampusZoneOption[] = [
  { code: null, get label() { return translate('Toàn ĐHQG-HCM'); } },
  { code: 'KTX_KHU_A', get label() { return translate('KTX Khu A'); } },
  { code: 'KTX_KHU_B', get label() { return translate('KTX Khu B'); } },
  { code: 'UIT', get label() { return translate('ĐH Công nghệ Thông tin (UIT)'); } },
  { code: 'BACH_KHOA_CS2', get label() { return translate('ĐH Bách Khoa (CS2)'); } },
  { code: 'KHTN', get label() { return translate('ĐH Khoa học Tự nhiên'); } },
  { code: 'NVH_SV', get label() { return translate('Nhà Văn hóa Sinh viên'); } },
];

export function getZoneLabel(code: string | null | undefined): string {
  if (!code) return translate('Toàn ĐHQG-HCM');
  const match = CAMPUS_ZONE_OPTIONS.find((item) => item.code === code);
  return match ? match.label : code;
}

interface PersistedPreferences {
  maskSensitiveInfo: boolean;
  hapticsEnabled: boolean;
  defaultLocationCode: string | null;
}

const DEFAULT_PREFERENCES: PersistedPreferences = {
  maskSensitiveInfo: true,
  hapticsEnabled: true,
  defaultLocationCode: null,
};

async function persistPreferences(prefs: PersistedPreferences): Promise<void> {
  try {
    if (typeof SecureStore.setItemAsync === 'function') {
      await SecureStore.setItemAsync(PREFERENCES_STORAGE_KEY, JSON.stringify(prefs));
    }
  } catch {
    // Web hoặc môi trường hạn chế lưu trữ cục bộ: giữ state trong bộ nhớ.
  }
}

export interface PreferencesState extends PersistedPreferences {
  hydrated: boolean;
  hydrate: () => Promise<void>;
  setMaskSensitiveInfo: (value: boolean) => void;
  setHapticsEnabled: (value: boolean) => void;
  setDefaultLocationCode: (code: string | null) => void;
  resetForTests: () => void;
}

function syncDiscoveryLocation(code: string | null, markDiscoveryStale = false): void {
  try {
    const discovery = useDiscovery.getState();
    discovery.setFilter({ locationCode: code ?? undefined });
    if (markDiscoveryStale && discovery.hasLoadedOnce) {
      discovery.markStale();
    }
  } catch {
    // Bỏ qua nếu discovery store chưa sẵn sàng.
  }
}

export const usePreferences = create<PreferencesState>((set, get) => ({
  ...DEFAULT_PREFERENCES,
  hydrated: false,

  hydrate: async () => {
    try {
      const raw =
        typeof SecureStore.getItemAsync === 'function'
          ? await SecureStore.getItemAsync(PREFERENCES_STORAGE_KEY)
          : null;
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedPreferences>;
        const next: PersistedPreferences = {
          maskSensitiveInfo:
            typeof parsed.maskSensitiveInfo === 'boolean'
              ? parsed.maskSensitiveInfo
              : DEFAULT_PREFERENCES.maskSensitiveInfo,
          hapticsEnabled:
            typeof parsed.hapticsEnabled === 'boolean'
              ? parsed.hapticsEnabled
              : DEFAULT_PREFERENCES.hapticsEnabled,
          defaultLocationCode:
            typeof parsed.defaultLocationCode === 'string' && parsed.defaultLocationCode.trim()
              ? parsed.defaultLocationCode.trim()
              : null,
        };
        set({ ...next, hydrated: true });
        if (next.defaultLocationCode && !useDiscovery.getState().filters.locationCode) {
          syncDiscoveryLocation(next.defaultLocationCode, false);
        }
        return;
      }
    } catch {
      // Bỏ qua lỗi đọc hoặc parse JSON cũ, dùng mặc định an toàn.
    }
    set({ hydrated: true });
  },

  setMaskSensitiveInfo: (value) => {
    const next: PersistedPreferences = {
      maskSensitiveInfo: value,
      hapticsEnabled: get().hapticsEnabled,
      defaultLocationCode: get().defaultLocationCode,
    };
    set(next);
    void persistPreferences(next);
  },

  setHapticsEnabled: (value) => {
    const next: PersistedPreferences = {
      maskSensitiveInfo: get().maskSensitiveInfo,
      hapticsEnabled: value,
      defaultLocationCode: get().defaultLocationCode,
    };
    set(next);
    void persistPreferences(next);
  },

  setDefaultLocationCode: (code) => {
    const normalized = typeof code === 'string' && code.trim() ? code.trim() : null;
    const next: PersistedPreferences = {
      maskSensitiveInfo: get().maskSensitiveInfo,
      hapticsEnabled: get().hapticsEnabled,
      defaultLocationCode: normalized,
    };
    set(next);
    void persistPreferences(next);
    syncDiscoveryLocation(normalized, true);
  },

  resetForTests: () => {
    set({ ...DEFAULT_PREFERENCES, hydrated: false });
  },
}));
