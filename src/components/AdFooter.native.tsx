import React, { useEffect, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { AppState, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { BANNER_MIN_WIDTH } from '../services/bannerPolicy';
import { currentBannerMode, prepareBanner } from '../services/bannerAds.native';

type SDK = NonNullable<Awaited<ReturnType<typeof prepareBanner>>>;

/** One native menu-only slot, outside the play area and safe from tap overlap. */
export default function AdFooter() {
  const focused = useIsFocused();
  const { width } = useWindowDimensions();
  const [active, setActive] = useState(AppState.currentState === 'active');
  const mode = currentBannerMode();
  useEffect(() => {
    if (!mode) return;
    const subscription = AppState.addEventListener('change', next => setActive(next === 'active'));
    return () => subscription.remove();
  }, [Boolean(mode)]);
  if (!mode || !focused || !active || width < BANNER_MIN_WIDTH) return null;
  return <ActiveFooter mode={mode} />;
}

function ActiveFooter({ mode }: { mode: NonNullable<ReturnType<typeof currentBannerMode>> }) {
  const [sdk, setSdk] = useState<SDK | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let mounted = true;
    void prepareBanner().then(ready => { if (mounted) setSdk(ready); }).catch(() => {});
    return () => { mounted = false; };
  }, []);
  if (!sdk || failed) return null;
  const { BannerAd, BannerAdSize, TestIds } = sdk;
  return (
    <View style={styles.slot} testID="toque-home-banner">
      <Text style={styles.label}>{loaded ? mode.kind === 'test' ? 'PUBLICIDADE · TESTE' : 'PUBLICIDADE' : ' '}</Text>
      <BannerAd
        unitId={mode.kind === 'test' ? TestIds.BANNER : mode.unitId}
        size={BannerAdSize.BANNER}
        requestOptions={{ requestNonPersonalizedAdsOnly: true }}
        onAdLoaded={() => setLoaded(true)}
        onAdFailedToLoad={() => setFailed(true)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { alignItems: 'center', flexShrink: 0, paddingTop: 6, paddingBottom: 2 },
  label: { fontSize: 9, color: '#AAB5DF', letterSpacing: 1, marginBottom: 3 },
});
