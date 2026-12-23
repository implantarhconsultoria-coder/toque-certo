type Client = 'ios' | 'android' | 'web' | string;
export const BANNER_MIN_WIDTH = 320;

/** Never fall back from a missing production ID to test inventory (or vice versa). */
export function bannerMode(input: {
  platform: Client; enabled?: string; test?: string; development: boolean; unitId?: string;
}): { kind: 'test' } | { kind: 'live'; unitId: string } | null {
  if (input.enabled !== 'true' || !['ios', 'android'].includes(input.platform)) return null;
  if (input.test === '1') return { kind: 'test' };
  if (input.development) return null;
  const unitId = input.unitId?.trim();
  if (!unitId || !/^ca-app-pub-9360827223542670\/\d{10}$/.test(unitId)) return null;
  return { kind: 'live', unitId };
}
