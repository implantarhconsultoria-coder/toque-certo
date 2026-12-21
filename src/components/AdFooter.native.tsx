import React, { useEffect, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { demoBannerCanMount, HOME_HORIZONTAL_GUTTER } from '../services/demoAdsUi';
import { onBannerConsentInvalidated, prepareDemoBanner } from '../services/rewardedAds.native';

type AdsModule = typeof import('react-native-google-mobile-ads');

/** Menu only. No overlay, no manual refresh, no fallback ad on failure. */
export default function AdFooter() {
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [measuredWidth, setMeasuredWidth] = useState(0);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', s => setActive(s === 'active'));
    return () => subscription.remove();
  }, []);

  return (
    <View
      collapsable={false}
      style={styles.fullWidth}
      onLayout={({ nativeEvent }) => setMeasuredWidth(nativeEvent.layout.width)}
    >
      {demoBannerCanMount(active, measuredWidth) && <ActiveFooter />}
    </View>
  );
}

function ActiveFooter() {
  const [sdk, setSdk] = useState<AdsModule | null>(null);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let mounted = true;
    let invalidated = false;
    const unsubscribe = onBannerConsentInvalidated(() => {
      invalidated = true;
      if (mounted) {
        setSdk(null);
        setLoaded(false);
      }
    });
    void prepareDemoBanner().then(ready => {
      if (mounted && !invalidated) setSdk(ready);
    });
    return () => { mounted = false; unsubscribe(); };
  }, []);

  if (!sdk || failed) return null;
  const { BannerAd, BannerAdSize, TestIds } = sdk;
  return (
    <View style={styles.slot}>
      <Text style={styles.label}>{loaded ? 'PUBLICIDADE · TESTE' : ' '}</Text>
      <BannerAd
        unitId={TestIds.BANNER}
        size={BannerAdSize.BANNER}
        onAdLoaded={() => setLoaded(true)}
        onAdFailedToLoad={() => setFailed(true)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fullWidth: { alignSelf: 'stretch', marginHorizontal: -HOME_HORIZONTAL_GUTTER },
  slot: { alignItems: 'center', minHeight: 66, marginTop: 32 },
  label: { fontSize: 9, color: '#AAB5DF', letterSpacing: 1, paddingBottom: 4 },
});
