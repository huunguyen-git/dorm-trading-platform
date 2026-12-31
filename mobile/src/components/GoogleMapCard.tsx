import { useTranslation } from '../i18n';
import { useMemo } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { LocationZone } from '../listings/types';
import {
  VNU_CENTER,
  openGoogleMapsDirections,
  openGoogleMapsPin,
  type CurrentCoordinates,
} from '../location/locationService';
import { component, primitive, semantic } from '../theme';
import { Icon } from './ui/Icon';

const MAP_DOCUMENT = 'https://map.unipass.invalid';
const isMapDocument = (url: string) => url === MAP_DOCUMENT || url === MAP_DOCUMENT + '/';

function validCoordinate(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= max;
}

export type GoogleMapMode = 'explore' | 'picker' | 'detail';

export interface GoogleMapCardProps {
  mode: GoogleMapMode;
  latitude?: number | null;
  longitude?: number | null;
  currentLocation?: CurrentCoordinates | null;
  zones?: LocationZone[];
  selectedZoneCode?: string | null;
  markerLabel?: string | null;
  height?: number;
  locating?: boolean;
  onSelectCoordinates?: (coords: CurrentCoordinates) => void;
  onSelectZone?: (zone: LocationZone) => void;
  onPressCurrentLocation?: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function GoogleMapCard({
  mode,
  latitude,
  longitude,
  currentLocation,
  zones = [],
  selectedZoneCode,
  markerLabel,
  height = 200,
  locating = false,
  onSelectCoordinates,
  onSelectZone,
  onPressCurrentLocation,
  style,
  testID,
}: GoogleMapCardProps) {
  const t = useTranslation();
  const focusLat = latitude ?? currentLocation?.latitude ?? VNU_CENTER.latitude;
  const focusLng = longitude ?? currentLocation?.longitude ?? VNU_CENTER.longitude;
  const visibleZones = useMemo(
    () => zones.slice(0, 30).filter((z) => validCoordinate(z.latitude, 90) && validCoordinate(z.longitude, 180)),
    [zones],
  );

  const html = useMemo(() => {
    const mapData = JSON.stringify({
      zones: visibleZones.map((z) => ({
        code: z.code,
        name: z.name,
        lat: z.latitude,
        lng: z.longitude,
        selected: z.code === selectedZoneCode,
      })),
      focus: [focusLat, focusLng],
      mode,
      markerLabel: markerLabel ?? t('Điểm giao nhận'),
      hasPrimaryPin: validCoordinate(latitude, 90) && validCoordinate(longitude, 180),
      current: currentLocation ? [currentLocation.latitude, currentLocation.longitude] : null,
    }).replace(/</g, '\\u003c');

    return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'unsafe-inline' https://unpkg.com/leaflet@1.9.4/dist/leaflet.js; style-src 'unsafe-inline' https://unpkg.com/leaflet@1.9.4/dist/leaflet.css; img-src data: https://unpkg.com/leaflet@1.9.4/dist/images/ https://mt0.google.com https://mt1.google.com https://mt2.google.com https://mt3.google.com" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"
    integrity="sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=" crossorigin="anonymous" />
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #ECE9E1; font-family: system-ui, -apple-system, sans-serif; }
    .leaflet-control-attribution { font-size: 9px; background: rgba(255,255,255,0.75); }
    .zone-label { background: #FFFDF9; border: 1.5px solid #B54128; color: #24221E; border-radius: 999px; padding: 2px 7px; font-size: 11px; font-weight: 600; box-shadow: 0 2px 6px rgba(0,0,0,0.16); white-space: nowrap; }
    .zone-label.active { background: #B54128; color: #FFFFFF; border-color: #FFFFFF; }
    .me-dot { width: 14px; height: 14px; border-radius: 50%; background: #1A73E8; border: 2.5px solid #FFFFFF; box-shadow: 0 0 0 6px rgba(26,115,232,0.22); }
  </style>
</head>
<body>
  <div id="map"></div>
  <script id="map-data" type="application/json">${mapData}</script>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"
    integrity="sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=" crossorigin="anonymous"></script>
  <script>
    (function () {
      if (typeof L === 'undefined') return;
      var data = JSON.parse(document.getElementById('map-data').textContent);
      var map = L.map('map', { zoomControl: true, attributionControl: false }).setView(data.focus, data.mode === 'detail' ? 16 : 15);
      L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&hl=vi&x={x}&y={y}&z={z}', {
        subdomains: ['0', '1', '2', '3'],
        maxZoom: 20
      }).addTo(map);

      data.zones.forEach(function (z) {
        var label = document.createElement('div');
        label.className = 'zone-label' + (z.selected ? ' active' : '');
        label.textContent = z.name;
        var icon = L.divIcon({
          className: '',
          html: label
        });
        var m = L.marker([z.lat, z.lng], { icon: icon }).addTo(map);
        m.on('click', function () {
          if (window.ReactNativeWebView) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'select_zone', code: z.code }));
          }
        });
      });

      var primaryMarker = null;
      if (data.hasPrimaryPin) {
        primaryMarker = L.marker(data.focus).addTo(map);
        var popupLabel = document.createElement('span');
        popupLabel.textContent = data.markerLabel;
        primaryMarker.bindPopup(popupLabel);
      }

      if (data.current) {
        var meIcon = L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [14, 14], iconAnchor: [7, 7] });
        L.marker(data.current, { icon: meIcon }).addTo(map);
      }

      if (data.mode === 'picker') {
        map.on('click', function (e) {
          var lat = Number(e.latlng.lat.toFixed(6));
          var lng = Number(e.latlng.lng.toFixed(6));
          if (primaryMarker) {
            primaryMarker.setLatLng([lat, lng]);
          } else {
            primaryMarker = L.marker([lat, lng]).addTo(map);
          }
          if (window.ReactNativeWebView) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'pick_location', latitude: lat, longitude: lng }));
          }
        });
      }
    })();
  </script>
</body>
</html>`;
  }, [t, currentLocation, focusLat, focusLng, latitude, longitude, markerLabel, mode, selectedZoneCode, visibleZones]);

  const handleMessage = (event: WebViewMessageEvent) => {
    if (!isMapDocument(event.nativeEvent.url) || event.nativeEvent.data.length > 1024) return;
    try {
      const payload = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        latitude?: number;
        longitude?: number;
        code?: string;
      };
      if (
        payload.type === 'pick_location' &&
        mode === 'picker' &&
        validCoordinate(payload.latitude, 90) &&
        validCoordinate(payload.longitude, 180)
      ) {
        onSelectCoordinates?.({
          latitude: payload.latitude,
          longitude: payload.longitude,
        });
      } else if (mode !== 'detail' && payload.type === 'select_zone' && typeof payload.code === 'string') {
        const matched = visibleZones.find((z) => z.code === payload.code);
        if (matched) {
          onSelectZone?.(matched);
        }
      }
    } catch {
      // Ignore malformed WebView messages.
    }
  };

  return (
    <View style={[styles.container, style]} testID={testID}>
      <View style={[styles.mapFrame, { height }]}>
        <WebView
          originWhitelist={['*']}
          source={{ html, baseUrl: MAP_DOCUMENT }}
          onShouldStartLoadWithRequest={({ url }) => isMapDocument(url) || url === 'about:blank'}
          javaScriptEnabled
          allowFileAccess={false}
          setSupportMultipleWindows={false}
          nestedScrollEnabled
          scrollEnabled={false}
          onMessage={handleMessage}
          style={styles.webview}
        />

        <View style={styles.floatingControls}>
          {onPressCurrentLocation ? (
            <Pressable
              testID={testID ? `${testID}-locate-btn` : 'map-locate-btn'}
              onPress={onPressCurrentLocation}
              disabled={locating}
              style={({ pressed }) => [styles.controlChip, pressed && styles.pressed]}
            >
              {locating ? (
                <ActivityIndicator size="small" color={semantic.color.accent} />
              ) : (
                <Icon name="crosshair" size={14} color={semantic.color.accent} />
              )}
              <Text style={styles.controlChipText}>{t('Vị trí hiện tại')}</Text>
            </Pressable>
          ) : null}

          <Pressable
            testID={testID ? `${testID}-open-google-maps-btn` : 'map-open-google-maps-btn'}
            onPress={() => {
              if (mode === 'detail') {
                void openGoogleMapsDirections(focusLat, focusLng);
              } else {
                void openGoogleMapsPin(focusLat, focusLng, markerLabel);
              }
            }}
            style={({ pressed }) => [styles.controlChipDark, pressed && styles.pressed]}
          >
            <Icon name="navigation" size={13} color={semantic.color.textInverse} />
            <Text style={styles.controlChipDarkText}>
              {mode === 'detail' ? t('Chỉ đường Google Maps') : t('Mở Google Maps')}
            </Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.footerRow}>
        <Icon name="map-pin" size={13} color={semantic.color.accent} />
        <Text style={styles.footerText} numberOfLines={1}>
          {markerLabel?.trim()
            ? markerLabel
            : mode === 'picker'
              ? t('Chạm lên bản đồ để chọn điểm hẹn trên Google Maps')
              : t('Làng Đại học ĐHQG-HCM')}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: primitive.radius.lg,
    overflow: 'hidden',
    backgroundColor: semantic.color.bgSurface,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
  },
  mapFrame: {
    position: 'relative',
    width: '100%',
    backgroundColor: semantic.color.bgSubtle,
  },
  webview: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  floatingControls: {
    position: 'absolute',
    right: primitive.space[2.5],
    bottom: primitive.space[2.5],
    left: primitive.space[2.5],
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: primitive.space[1.5],
  },
  controlChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1],
    minHeight: component.button.minHeightSm - 6,
    paddingHorizontal: primitive.space[2.5],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.bgSurface,
    borderWidth: 1,
    borderColor: semantic.color.borderHairline,
    ...primitive.elevation.thumb,
  },
  controlChipText: {
    ...semantic.type.micro,
    color: semantic.color.textPrimary,
    fontWeight: primitive.fontWeight.semibold,
  },
  controlChipDark: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1],
    minHeight: component.button.minHeightSm - 6,
    paddingHorizontal: primitive.space[2.5],
    borderRadius: primitive.radius.full,
    backgroundColor: semantic.color.accent,
    ...primitive.elevation.thumb,
  },
  controlChipDarkText: {
    ...semantic.type.micro,
    color: semantic.color.textInverse,
    fontWeight: primitive.fontWeight.semibold,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: primitive.space[1.5],
    paddingHorizontal: primitive.space[3],
    paddingVertical: primitive.space[2],
    backgroundColor: semantic.color.bgSubtle,
  },
  footerText: {
    ...semantic.type.caption,
    color: semantic.color.textSecondary,
    flex: 1,
  },
  pressed: {
    opacity: primitive.opacity.pressed,
  },
});
