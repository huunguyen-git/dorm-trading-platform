const { withAndroidManifest } = require('expo/config-plugins');

const REQUIRED_PERMISSIONS = [
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.VIBRATE',
  'android.permission.WAKE_LOCK',
  'android.permission.RECEIVE_BOOT_COMPLETED',
];

const DEFAULT_CHANNEL_META_NAME = 'com.google.firebase.messaging.default_notification_channel_id';

module.exports = function withAndroidNotificationConfig(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest.$ = manifest.$ || {};
    if (!manifest.$['xmlns:tools']) {
      manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
    }

    manifest['uses-permission'] = manifest['uses-permission'] || [];
    const existingPermissions = new Set(
      manifest['uses-permission']
        .map((entry) => entry?.$?.['android:name'])
        .filter(Boolean),
    );
    for (const perm of REQUIRED_PERMISSIONS) {
      if (!existingPermissions.has(perm)) {
        manifest['uses-permission'].push({
          $: { 'android:name': perm },
        });
      }
    }

    const application = manifest.application?.[0];
    if (application) {
      application['meta-data'] = application['meta-data'] || [];
      const existingIndex = application['meta-data'].findIndex(
        (entry) => entry?.$?.['android:name'] === DEFAULT_CHANNEL_META_NAME,
      );
      const metaEntry = {
        $: {
          'android:name': DEFAULT_CHANNEL_META_NAME,
          'android:value': 'orders',
          'tools:replace': 'android:value',
        },
      };
      if (existingIndex >= 0) {
        application['meta-data'][existingIndex] = metaEntry;
      } else {
        application['meta-data'].push(metaEntry);
      }
    }

    return cfg;
  });
};
