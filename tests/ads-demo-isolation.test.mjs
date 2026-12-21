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
  let allowed = consent, gatherOverride = null, privacyOverride = null, now = 1_000;
  const info = () => ({canRequestAds:allowed,privacyOptionsRequirementStatus:'REQUIRED'});
  const ads = {
    AdsConsent: {
      gatherConsent: async () => { log.push('consent'); return gatherOverride ? gatherOverride() : info(); },
      getConsentInfo: async () => { log.push('consent-info'); return info(); },
      showPrivacyOptionsForm: async () => { log.push('privacy-form'); await privacyOverride?.(); },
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
  const api = new vm.Script(native + '\n({startAds,showRewardedAd,rewardedAdsAvailable,prepareDemoBanner,showAdPrivacyOptions,onBannerConsentInvalidated,usingTestAds})').runInNewContext({
    process:{env}, Platform:{OS:platform}, Alert:{alert(){}}, AppState:{currentState:'active'},
    RewardedController:controller, newId:() => String(sdkCalls+loads),
    startAdTelemetryLifecycle() { log.push('telemetry-local'); }, recordAdEvent:e => log.push(e.kind), toMicros:() => 0,
    __DEV__:false, setTimeout, clearTimeout, Date:{now:()=>now},
    require(name) {
      sdkCalls++;
      if (name === 'react-native-google-mobile-ads') return ads;
      if (name === 'expo-tracking-transparency') return {getTrackingPermissionsAsync:async () => { log.push('ATT'); return {status:'denied'}; }};
      throw Error(name);
    },
  });
  return { api, state:() => ({sdkCalls,loads,shows,ids,log}),
    setConsent(v) { allowed=v; },
    setGather(fn) { gatherOverride=fn; },
    setPrivacy(fn) { privacyOverride=fn; },
    advance(ms) { now+=ms; },
  };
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

const qaAndroid = profiles['ads-validation'].env;
const settle = () => new Promise(resolve => setImmediate(resolve));

test('revoked SDK consent blocks banner and cached rewarded after init', async () => {
  const h = mount(qaAndroid);
  h.api.startAds();
  await settle();
  assert.equal(h.state().loads,1);
  h.setConsent(false);
  assert.equal(await h.api.prepareDemoBanner(),null);
  assert.equal(await h.api.showRewardedAd('revoked'),false);
  assert.equal(h.state().shows,0);
  assert.equal(h.state().loads,1);
});

test('privacy form revocation removes eligibility without a second initialization', async () => {
  const h = mount(qaAndroid);
  await h.api.prepareDemoBanner();
  h.setPrivacy(() => h.setConsent(false));
  await h.api.showAdPrivacyOptions();
  await settle();
  assert.equal(await h.api.prepareDemoBanner(),null);
  assert.equal(h.state().log.filter(x=>x==='initialize').length,1);
  assert.equal(h.state().loads,0);
});

test('accepted changed settings reuse SDK init, not old ad', async () => {
  const h = mount(qaAndroid);
  h.api.startAds();
  await settle();
  assert.equal(h.state().loads,1);
  await h.api.showAdPrivacyOptions();
  await settle();
  assert.equal(h.state().loads,2);
  assert.equal(h.state().log.filter(x=>x==='initialize').length,1);
});

test('pending consent cannot initialize after privacy edit supersedes it', async () => {
  const h = mount(qaAndroid);
  let finish;
  h.setGather(() => new Promise(resolve => { finish=resolve; }));
  const banner = h.api.prepareDemoBanner();
  const edit = h.api.showAdPrivacyOptions();
  h.setGather(null);
  h.setPrivacy(() => h.setConsent(false));
  finish({canRequestAds:true});
  assert.equal(await banner,null);
  await edit;
  await settle();
  assert.equal(h.state().log.filter(x=>x==='initialize').length,0);
  assert.equal(h.state().loads,0);
});

test('failed UMP refresh fails closed even with cached true and backs off', async () => {
  const h = mount(qaAndroid);
  h.setGather(() => { throw Error('fixture UMP unavailable'); });
  assert.equal(await h.api.prepareDemoBanner(),null);
  assert.equal(await h.api.prepareDemoBanner(),null);
  assert.equal(h.state().log.filter(x=>x==='consent').length,1);
  assert.equal(h.state().log.filter(x=>x==='initialize').length,0);
  h.advance(15_001);
  h.setGather(null);
  assert.equal((await h.api.prepareDemoBanner()).TestIds.BANNER,'official-google-banner-fixture');
  assert.equal(h.state().log.filter(x=>x==='initialize').length,1);
});

test('a mounted banner is invalidated while the privacy form is still pending', async () => {
  const h = mount(qaAndroid);
  assert.ok(await h.api.prepareDemoBanner());
  let hidden=0, proceed;
  const stop=h.api.onBannerConsentInvalidated(()=>{ hidden++; });
  h.setPrivacy(()=>new Promise(r=>{proceed=r;}));
  const editing=h.api.showAdPrivacyOptions();
  assert.equal(hidden,1);
  assert.equal(await h.api.prepareDemoBanner(),null);
  await settle();
  proceed();
  await editing;
  stop();
  h.setPrivacy(null);
  await h.api.showAdPrivacyOptions();
  assert.equal(hidden,1);
});
