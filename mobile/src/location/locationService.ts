import { systemText, translate } from '../i18n';
import * as Location from 'expo-location';
import { Linking } from 'react-native';
import type { LocationZone } from '../listings/types';

export interface CurrentCoordinates {
  latitude: number;
  longitude: number;
}

export interface CurrentLocationResult extends CurrentCoordinates {
  addressLabel: string;
  nearestZone: LocationZone | null;
  distanceToZoneKm: number | null;
}

export const VNU_CENTER: CurrentCoordinates = {
  latitude: 10.8781,
  longitude: 106.8062,
};

export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return 6371 * c;
}

export function findNearestZone(
  latitude: number,
  longitude: number,
  zones: LocationZone[],
): { zone: LocationZone | null; distanceKm: number | null } {
  let bestZone: LocationZone | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const zone of zones) {
    if (typeof zone.latitude !== 'number' || typeof zone.longitude !== 'number') continue;
    const distance = haversineDistanceKm(latitude, longitude, zone.latitude, zone.longitude);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestZone = zone;
    }
  }
  return {
    zone: bestZone,
    distanceKm: Number.isFinite(bestDistance) ? Math.round(bestDistance * 100) / 100 : null,
  };
}

export async function reverseGeocodeWithGoogleMaps(
  latitude: number,
  longitude: number,
): Promise<string | null> {
  const apiKey = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY?.trim();
  if (apiKey) {
    try {
      const response = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?latlng=${latitude},${longitude}&language=vi&key=${encodeURIComponent(apiKey)}`,
      );
      if (response.ok) {
        const json = (await response.json()) as {
          results?: Array<{ formatted_address?: string }>;
        };
        const formatted = json.results?.[0]?.formatted_address?.trim();
        if (formatted) {
          return formatted.replace(/,\s*Việt Nam$/i, '').trim();
        }
      }
    } catch {
      // Fallback to native device reverse geocode below.
    }
  }

  try {
    const places = await Location.reverseGeocodeAsync({ latitude, longitude });
    const first = places[0];
    if (!first) return null;
    const parts = [first.name, first.street, first.district, first.city]
      .filter((value): value is string => Boolean(value && value.trim().length > 0))
      .filter((value, idx, arr) => arr.indexOf(value) === idx);
    return parts.length > 0 ? parts.slice(0, 3).join(', ') : null;
  } catch {
    return null;
  }
}

export async function fetchCurrentLocation(
  zones: LocationZone[] = [],
): Promise<CurrentLocationResult> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (permission.status !== 'granted') {
    throw new Error(translate('Vui lòng cấp quyền truy cập vị trí để tự động định vị trên bản đồ.'));
  }

  const position = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.Balanced,
  });
  const latitude = Number(position.coords.latitude.toFixed(6));
  const longitude = Number(position.coords.longitude.toFixed(6));

  const { zone, distanceKm } = findNearestZone(latitude, longitude, zones);
  const geocoded = await reverseGeocodeWithGoogleMaps(latitude, longitude);
  const fallbackLabel = zone
    ? translate('Gần {0}', systemText(zone.name))
    : `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;

  return {
    latitude,
    longitude,
    addressLabel: geocoded ?? fallbackLabel,
    nearestZone: zone,
    distanceToZoneKm: distanceKm,
  };
}

export async function openGoogleMapsPin(
  latitude: number,
  longitude: number,
  label?: string | null,
): Promise<void> {
  const query = label?.trim()
    ? `${latitude},${longitude} (${label.trim()})`
    : `${latitude},${longitude}`;
  const url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  await Linking.openURL(url);
}

export async function openGoogleMapsDirections(
  latitude: number,
  longitude: number,
): Promise<void> {
  const url = `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}&travelmode=two-wheeler`;
  await Linking.openURL(url);
}
