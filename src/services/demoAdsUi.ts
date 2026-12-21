/** Shared spacing for Start's scroll content and its full-width banner wrapper. */
export const HOME_HORIZONTAL_GUTTER = 22;
export const GOOGLE_FIXED_DEMO_BANNER_WIDTH = 320;

export function demoBannerCanMount(isActive: boolean, measuredWidth: number): boolean {
  return isActive && Number.isFinite(measuredWidth) && measuredWidth >= GOOGLE_FIXED_DEMO_BANNER_WIDTH;
}

/** Null leaves the daily reward eligible after an unsuccessful video. */
export function dailyClaimMultiplier(withAd: boolean, earned: boolean): 1 | 2 | null {
  return !withAd ? 1 : earned ? 2 : null;
}
