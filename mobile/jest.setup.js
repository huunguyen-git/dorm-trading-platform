jest.mock('@expo/vector-icons/Feather', () => {
  const React = require('react');
  const { View } = require('react-native');
  const MockFeather = React.forwardRef(
    (
      {
        testID,
        accessibilityLabel,
        accessibilityElementsHidden,
        importantForAccessibility,
        style,
      },
      ref,
    ) =>
      React.createElement(View, {
        ref,
        testID,
        accessibilityLabel,
        accessibilityElementsHidden,
        importantForAccessibility,
        style,
      }),
  );
  MockFeather.displayName = 'Feather';
  return { __esModule: true, default: MockFeather };
});

jest.mock('@expo/vector-icons/Ionicons', () => {
  const React = require('react');
  const { View } = require('react-native');
  const MockIonicons = React.forwardRef(
    (
      {
        name,
        testID,
        accessibilityLabel,
        accessibilityElementsHidden,
        importantForAccessibility,
        style,
      },
      ref,
    ) =>
      React.createElement(View, {
        ref,
        testID: testID ?? (name ? `ionicon-${name}` : undefined),
        accessibilityLabel,
        accessibilityElementsHidden,
        importantForAccessibility,
        style,
      }),
  );
  MockIonicons.displayName = 'Ionicons';
  return { __esModule: true, default: MockIonicons };
});

jest.mock('expo-device', () => ({
  isDevice: false,
  brand: 'MockDevice',
  modelName: 'Simulator',
}));

jest.mock('expo-notifications', () => ({
  AndroidImportance: { MAX: 5, HIGH: 4, DEFAULT: 3 },
  AndroidNotificationPriority: { MAX: 'max', HIGH: 'high', DEFAULT: 'default' },
  AndroidNotificationVisibility: { PUBLIC: 1, PRIVATE: 0, SECRET: -1 },
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn().mockResolvedValue(undefined),
  getPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted', canAskAgain: true }),
  requestPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted', canAskAgain: true }),
  getExpoPushTokenAsync: jest.fn().mockResolvedValue({ data: 'ExponentPushToken[mock-token]' }),
  scheduleNotificationAsync: jest.fn().mockResolvedValue('mock-notification-id'),
  setBadgeCountAsync: jest.fn().mockResolvedValue(true),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponseAsync: jest.fn().mockResolvedValue(null),
  clearLastNotificationResponseAsync: jest.fn().mockResolvedValue(undefined),
  dismissAllNotificationsAsync: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3, High: 4 },
  requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  getCurrentPositionAsync: jest.fn().mockResolvedValue({
    coords: { latitude: 10.8781, longitude: 106.8062 },
  }),
  reverseGeocodeAsync: jest.fn().mockResolvedValue([
    {
      name: 'KTX Khu A ĐHQG-HCM',
      street: 'Tạ Quang Bửu',
      district: 'Đông Hòa',
      city: 'Dĩ An',
      region: 'Bình Dương',
    },
  ]),
}));

jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');
  const MockWebView = React.forwardRef((props, ref) =>
    React.createElement(View, {
      ref,
      testID: props.testID ?? 'mock-webview',
      accessibilityLabel: props.accessibilityLabel ?? 'Bản đồ Google Maps',
    }),
  );
  MockWebView.displayName = 'WebView';
  return { __esModule: true, WebView: MockWebView, default: MockWebView };
});
