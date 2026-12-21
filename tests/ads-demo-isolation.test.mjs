import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const transpile = source => stripTypeScriptTypes(source.replaceAll(/^import[^\n]*\n/gm, '').replaceAll(/^export /gm, ''));
const profiles = JSON.parse(read('../eas.json')).build;
const native = transpile(read('../src/services/rewardedAds.native.ts'));
const logic = transpile(read('../src/services/rewardedController.ts'));
const auth = transpile(read('../src/auth/supabase.ts'));
const telemetry = read('../src/services/adTelemetry.ts');
const controller = new vm.Script(logic + '\nRewardedController').runInNewContext({setTimeout, clearTimeout});

function mount(env, { platform = 'android', consent = true, choice = 'reward' } = {}) {
  const log = [], sub = new Map(), ids = []; let loads = 0, shows = 0, sdkCalls = 0;
  const ads = {
    AdsConsent: {
      gatherConsent: async () => { log.push('consent'); return {canRequestAds:consent}; },
      getConsentInfo: async () => ({canRequestAds:consent}),
    },
    TestIds: {REWARDED:'official-google-test-fixture', BANNER:'official-google-banner-fixture'},
    RewardedAd: { createForAdRequest: id => {
      ids.push(id);
      return {
        load() { loads++; queueMicrotask(() => sub.get('loaded')?.()); },
        async show() { shows++; if (choice === 'reward') { sub.get('earned')?.({type:'coins',amount:1}); sub.get('earned')?.({type:'coins',amount:1}); } sub.get('closed')?.(); },
        addAdEventListener(event, fn) { sub.set(event,fn); return () => sub.delete(event); },
      };
    }},
    RewardedAdEventType: {LOADED:'loaded', EARNED_REWARD:'earned'},
    AdEventType: {ERROR:'error', OPENED:'opened', CLOSED:'closed', PAID:'paid', IMPRESSION:'impression', CLICKED:'clicked'},
    default: () => ({initialize:async () => { log.push('initialize'); }}),
  };
  const api = new vm.Script(native + '\n({startAds,showRewardedAd,rewardedAdsAvailable,prepareDemoBanner,usingTestAds})').runInNewContext({
    process:{env}, Platform:{OS:platform}, Alert:{alert(){}}, AppState:{currentState:'active'},
    RewardedController:controller, newId:() => String(sdkCalls+loads),
    startAdTelemetryLifecycle() { log.push('telemetry-local'); }, recordAdEvent:e => log.push(e.kind), toMicros:() => 0,
    __DEV__:false, setTimeout, clearTimeout,
    require(name) {
      sdkCalls++;
      if (name === 'react-native-google-mobile-ads') return ads;
      if (name === 'expo-tracking-transparency') return {getTrackingPermissionsAsync:async () => { log.push('ATT'); return {status:'denied'}; }};
      throw Error(name);
    },
  });
  return { api, state:() => ({sdkCalls,loads,shows,ids,log}) };
}

for (const [label, env] of [
  ['default',{}], ['preview',profiles.preview.env||{}], ['production',profiles.production.env],
  ['testflight',profiles.testflight.env], ['no QA flag',{EXPO_PUBLIC_ADS_ENABLED:'true',EXPO_PUBLIC_ADMOB_USE_TEST_IDS:'1'}],
  ['no test IDs',{EXPO_PUBLIC_ADS_ENABLED:'true',EXPO_PUBLIC_ADS_QA_ONLY:'1'}],
  ['no enable switch',{EXPO_PUBLIC_ADMOB_USE_TEST_IDS:'1',EXPO_PUBLIC_ADS_QA_ONLY:'1'}],
]) test(label + ' does not initialize the SDK', async () => {
  const h = mount(env); h.api.startAds();
  assert.equal(await h.api.showRewardedAd('qa'),false); assert.equal(h.state().sdkCalls,0);
});

for (const [platform, profile] of [['android','ads-validation'],['ios','ads-validation-ios']]) {
  for (const scenario of ['reward','closed_without_reward','no_consent']) {
    test(platform + ' demo: ' + scenario, async () => {
      const h = mount(profiles[profile].env,{platform,consent:scenario!=='no_consent',choice:scenario});
      assert.equal(h.api.usingTestAds,true);
      assert.equal(await h.api.showRewardedAd('qa'),scenario==='reward');
      const s = h.state();
      assert.ok(s.ids.every(id => id==='official-google-test-fixture'));
      assert.equal(s.log.filter(x=>x==='reward').length,scenario==='reward'?1:0);
      if (scenario==='no_consent') assert.deepEqual([s.loads,s.shows,s.ids.length],[0,0,0]);
      else if (platform==='ios') assert.ok(s.log.indexOf('consent')<s.log.indexOf('ATT') && s.log.indexOf('ATT')<s.log.indexOf('initialize'));
    });
  }
}
test('QA refuses a configured production Supabase and remote ad telemetry', () => {
  const env = { ...profiles['ads-validation'].env, EXPO_PUBLIC_SUPABASE_URL:'https://dummy.supabase.co',
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'mock-only', EXPO_PUBLIC_AD_TELEMETRY_REMOTE:'1'};
  const isolated = new vm.Script(auth+'\n({authConfigured,supabase})').runInNewContext({
    process:{env}, Platform:{OS:'android'}, createClient(){throw Error('QA created remote client');}
  });
  assert.equal(isolated.authConfigured,false); assert.equal(isolated.supabase,null);
  const m = telemetry.match(/const remoteTelemetryEnabled =\s*[^;]+;/);
  assert.ok(m, 'remote telemetry guard found');
  assert.equal(new vm.Script(m[0]+'\nremoteTelemetryEnabled').runInNewContext({process:{env},supabase:{}}),false);
});


test('banner gate shares initialized SDK; denied consent and store profiles return no SDK', async () => {
  const demo = mount(profiles['ads-validation'].env);
  assert.equal((await demo.api.prepareDemoBanner()).TestIds.BANNER, 'official-google-banner-fixture');
  assert.equal(demo.state().log.filter(x => x === 'initialize').length, 1);
  assert.equal(demo.state().shows, 0);
  const denied = mount(profiles['ads-validation'].env, { consent: false });
  assert.equal(await denied.api.prepareDemoBanner(), null);
  assert.ok(!denied.state().log.includes('initialize'));
  const store = mount(profiles.production.env);
  assert.equal(await store.api.prepareDemoBanner(), null);
  assert.equal(store.state().sdkCalls, 0);
});
