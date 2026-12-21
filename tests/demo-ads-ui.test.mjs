import assert from 'node:assert/strict';
import test from 'node:test';
import { dailyClaimMultiplier, demoBannerCanMount } from '../src/services/demoAdsUi.ts';

test('banner fits a measured safe area of 320, 360, 363 and 364 points', () => {
  for (const width of [320, 360, 363, 364]) assert.equal(demoBannerCanMount(true, width), true);
});

test('no banner before layout, when clipped or while inactive', () => {
  for (const width of [0, 319.9, NaN, Infinity]) assert.equal(demoBannerCanMount(true, width), false);
  assert.equal(demoBannerCanMount(false, 360), false);
});

test('ordinary daily reward stays available without a video', () => {
  assert.equal(dailyClaimMultiplier(false, false), 1);
});

test('closed, unavailable or failed video does not consume daily reward', () => {
  assert.equal(dailyClaimMultiplier(true, false), null);
  assert.equal(dailyClaimMultiplier(true, true), 2);
});
