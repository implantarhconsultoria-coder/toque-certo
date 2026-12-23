import { Platform } from 'react-native';
import { bannerMode } from './bannerPolicy';
import { prepareBannerAds } from './rewardedAds.native';

export function currentBannerMode() {
  const unitId = Platform.OS === 'ios'
    ? process.env.EXPO_PUBLIC_ADMOB_BANNER_IOS
    : process.env.EXPO_PUBLIC_ADMOB_BANNER_ANDROID;
  return bannerMode({
    platform: Platform.OS,
    enabled: process.env.EXPO_PUBLIC_BANNERS_ENABLED,
    test: process.env.EXPO_PUBLIC_ADMOB_USE_TEST_IDS,
    development: __DEV__,
    unitId,
  });
}

export function bannerAdsAvailable(): boolean {
  return currentBannerMode() !== null;
}

export async function prepareBanner() {
  if (!bannerAdsAvailable() || !await prepareBannerAds()) return null;
  return require('react-native-google-mobile-ads') as typeof import('react-native-google-mobile-ads');
}
