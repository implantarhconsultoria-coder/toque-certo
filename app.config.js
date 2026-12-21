const { withAndroidManifest } = require('expo/config-plugins');

const advertisingIdPermission = 'com.google.android.gms.permission.AD_ID';
const portraitFeature = 'android.hardware.screen.portrait';

function withOptionalPortraitFeature(config) {
  return withAndroidManifest(config, config => {
    const manifest = config.modResults.manifest;
    const features = manifest['uses-feature'] ?? [];
    manifest['uses-feature'] = [
      ...features.filter(feature => feature.$['android:name'] !== portraitFeature),
      { $: { 'android:name': portraitFeature, 'android:required': 'false' } },
    ];
    return config;
  });
}

module.exports = ({ config }) => {
  config = withOptionalPortraitFeature(config);
  const demo = process.env.EXPO_PUBLIC_ADS_QA_ONLY === '1'
    && process.env.EXPO_PUBLIC_ADS_ENABLED === 'true'
    && process.env.EXPO_PUBLIC_ADMOB_USE_TEST_IDS === '1';
  if (demo) return {
    ...config,
    name: 'Toque Certo QA',
    scheme: 'toquecertoqa',
    ios: { ...config.ios, bundleIdentifier: 'com.implanta.toquecerto.qa' },
    android: { ...config.android, package: 'com.implanta.toquecerto.qa' },
    plugins: config.plugins.map(plugin => (
      Array.isArray(plugin) && plugin[0] === 'react-native-google-mobile-ads'
        ? [plugin[0], { ...plugin[1],
          iosAppId: 'ca-app-pub-3940256099942544~1458002511',
          androidAppId: 'ca-app-pub-3940256099942544~3347511713',
          delayAppMeasurementInit: true }]
        : plugin
    )),
  };

  return {
    ...config,
    android: {
      ...config.android,
      blockedPermissions: [
        ...(config.android?.blockedPermissions ?? []),
        advertisingIdPermission,
      ],
    },
    plugins: config.plugins.map(plugin => {
      if (!Array.isArray(plugin)) return plugin;

      const [name, options] = plugin;
      if (name === 'react-native-google-mobile-ads') {
        const pausedOptions = { ...options, delayAppMeasurementInit: true };
        delete pausedOptions.userTrackingUsageDescription;
        return [name, pausedOptions];
      }
      if (name === 'expo-tracking-transparency') {
        return [name, { ...options, userTrackingPermission: false }];
      }
      return plugin;
    }),
  };
};
