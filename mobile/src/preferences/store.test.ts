import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { Vibration } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useDiscovery } from '../listings/discoveryStore';
import { buildListingSearchQuery } from '../listings/discoveryApi';
import { triggerLightHaptic } from '../utils/haptics';
import { getZoneLabel, usePreferences } from './store';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const mockedGetItem = SecureStore.getItemAsync as unknown as jest.Mock<(key: string) => Promise<string | null>>;
const mockedSetItem = SecureStore.setItemAsync as unknown as jest.Mock<(key: string, value: string) => Promise<void>>;

describe('usePreferences', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    usePreferences.getState().resetForTests();
    useDiscovery.getState().reset();
  });

  test('starts with safe defaults', () => {
    const state = usePreferences.getState();
    expect(state.maskSensitiveInfo).toBe(true);
    expect(state.hapticsEnabled).toBe(true);
    expect(state.defaultLocationCode).toBeNull();
    expect(getZoneLabel(null)).toBe('Toàn ĐHQG-HCM');
    expect(getZoneLabel('KTX_KHU_A')).toBe('KTX Khu A');
  });

  test('persists preferences on toggle and restores on hydrate', async () => {
    mockedSetItem.mockResolvedValue(undefined);

    usePreferences.getState().setMaskSensitiveInfo(false);
    usePreferences.getState().setHapticsEnabled(false);
    usePreferences.getState().setDefaultLocationCode('KTX_KHU_A');

    expect(useDiscovery.getState().filters.locationCode).toBe('KTX_KHU_A');
    expect(mockedSetItem).toHaveBeenCalledWith(
      'dorm_user_preferences_v1',
      JSON.stringify({
        maskSensitiveInfo: false,
        hapticsEnabled: false,
        defaultLocationCode: 'KTX_KHU_A',
      }),
    );

    usePreferences.getState().resetForTests();
    useDiscovery.getState().reset();
    mockedGetItem.mockResolvedValueOnce(
      JSON.stringify({
        maskSensitiveInfo: false,
        hapticsEnabled: false,
        defaultLocationCode: 'KTX_KHU_B',
      }),
    );

    await usePreferences.getState().hydrate();
    const hydrated = usePreferences.getState();
    expect(hydrated.hydrated).toBe(true);
    expect(hydrated.maskSensitiveInfo).toBe(false);
    expect(hydrated.hapticsEnabled).toBe(false);
    expect(hydrated.defaultLocationCode).toBe('KTX_KHU_B');
    expect(useDiscovery.getState().filters.locationCode).toBe('KTX_KHU_B');
  });

  test('triggerLightHaptic respects hapticsEnabled preference', () => {
    const vibrateSpy = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => {});

    usePreferences.getState().setHapticsEnabled(false);
    triggerLightHaptic();
    expect(vibrateSpy).not.toHaveBeenCalled();

    usePreferences.getState().setHapticsEnabled(true);
    triggerLightHaptic();
    expect(vibrateSpy).toHaveBeenCalledTimes(1);

    vibrateSpy.mockRestore();
  });

  test('switching from GPS to a campus zone replaces the distance origin', () => {
    useDiscovery.getState().setFilter({ lat: 10.878, lng: 106.806, radiusKm: 2, sort: 'distance_asc' });
    usePreferences.getState().setDefaultLocationCode('KTX_KHU_B');
    const params = new URLSearchParams(buildListingSearchQuery(useDiscovery.getState().filters));
    expect(params.get('locationCode')).toBe('KTX_KHU_B');
    expect(params.get('sort')).toBe('distance_asc');
    expect(params.has('lat')).toBe(false);
    expect(params.has('lng')).toBe(false);
    expect(params.has('radiusKm')).toBe(false);
    usePreferences.getState().setDefaultLocationCode(null);
    expect(useDiscovery.getState().filters.locationCode).toBeUndefined();
  });
});
