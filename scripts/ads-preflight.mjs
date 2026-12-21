// Verificação estática da monetização antes de uma build de loja.
// Falha se a produção estiver configurada com anúncios de teste ou se os IDs auditados mudarem.
import { readFileSync } from 'node:fs';

const errors = [];
const app = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8')).expo;
const eas = JSON.parse(readFileSync(new URL('../eas.json', import.meta.url), 'utf8'));
const native = readFileSync(new URL('../src/services/rewardedAds.native.ts', import.meta.url), 'utf8');

const EXPECTED = {
  iosAppId: 'ca-app-pub-9360827223542670~8448936195',
  androidAppId: 'ca-app-pub-9360827223542670~1221182868',
  rewardedIos: 'ca-app-pub-9360827223542670/2709077242',
  rewardedAndroid: 'ca-app-pub-9360827223542670/8368598037',
};

const adsPlugin = app.plugins.find(p => Array.isArray(p) && p[0] === 'react-native-google-mobile-ads')?.[1];
if (!adsPlugin) errors.push('Plugin react-native-google-mobile-ads ausente em app.json.');
else {
  if (adsPlugin.iosAppId !== EXPECTED.iosAppId) errors.push('iosAppId do AdMob diferente do auditado.');
  if (adsPlugin.androidAppId !== EXPECTED.androidAppId) errors.push('androidAppId do AdMob diferente do auditado.');
  const sk = adsPlugin.skAdNetworkItems ?? [];
  if (!sk.includes('cstr6suwn9.skadnetwork')) errors.push('SKAdNetwork do Google (cstr6suwn9) ausente.');
  if (new Set(sk).size !== sk.length) errors.push('SKAdNetwork duplicado.');
  if (/3940256099942544/.test(JSON.stringify(adsPlugin))) errors.push('App ID de teste no plugin.');
}
if (!app.plugins.some(p => (Array.isArray(p) ? p[0] : p) === 'expo-tracking-transparency')) {
  errors.push('Plugin expo-tracking-transparency ausente (ATT no iOS).');
}
if (/ca-app-pub-\d/.test(native) || !native.includes('ads.TestIds.REWARDED')) errors.push('Runtime QA deve usar somente IDs demo do SDK, sem fallback.');
if (/requestNonPersonalizedAdsOnly\s*:\s*true/.test(native)) errors.push('Anúncios não personalizados forçados para todos.');

const demoProfiles = new Set(['ads-validation', 'ads-validation-ios', 'android-cohort-testlab']);
for (const [name, profile] of Object.entries(eas.build ?? {})) {
  if (demoProfiles.has(name)) continue;
  const env = profile.env ?? {};
  if (env.EXPO_PUBLIC_ADS_ENABLED === 'true' || env.EXPO_PUBLIC_ADS_QA_ONLY === '1' ||
      env.EXPO_PUBLIC_ADMOB_USE_TEST_IDS === '1') errors.push(`Perfil ${name} tenta habilitar anúncio fora do QA.`);
}
for (const name of ['production', 'testflight']) {
  const env = eas.build?.[name]?.env ?? {};
  if (env.EXPO_PUBLIC_ADS_ENABLED !== 'false') errors.push(`Perfil ${name} deve manter os anúncios explicitamente desligados.`);
  if (env.EXPO_PUBLIC_AD_DIAGNOSTICS === '1') errors.push(`Perfil ${name} exibe diagnóstico.`);
  for (const k of ['EXPO_PUBLIC_ADMOB_REWARDED_IOS', 'EXPO_PUBLIC_ADMOB_REWARDED_ANDROID']) {
    if (env[k] && /3940256099942544/.test(env[k])) errors.push(`Perfil ${name}: ${k} é ID de teste.`);
  }
}
for (const name of demoProfiles) {
  const env = eas.build?.[name]?.env ?? {};
  if (env.EXPO_PUBLIC_ADMOB_USE_TEST_IDS !== '1' || env.EXPO_PUBLIC_ADS_QA_ONLY !== '1' ||
      env.EXPO_PUBLIC_ADS_ENABLED !== 'true' || env.EXPO_PUBLIC_AD_TELEMETRY_REMOTE !== '0') {
    errors.push(`Perfil ${name} precisa isolar QA, usar somente IDs de teste e desativar telemetria remota.`);
  }
  if (eas.build?.[name]?.distribution !== 'internal') errors.push(`Perfil ${name} deve manter distribuição interna.`);
  if (eas.build?.[name]?.autoIncrement === true) errors.push(`Perfil ${name} não deve incrementar versão compartilhada.`);
}

const ftl = eas.build?.['android-cohort-testlab'];
const ftlDir = 'android/app/build/outputs/toque-testlab-verified';
const cohortAbi = ftl?.env?.TOQUE_QA_ABI ?? 'arm64-v8a';
const cohortFileAbi = cohortAbi === 'arm64-v8a' ? 'arm64' : cohortAbi === 'x86_64' ? 'x86_64' : null;
const ftlApp = ftlDir + '/Toque-Certo-QA-' + cohortFileAbi + '.apk';
if (cohortFileAbi === null || ftl?.android?.withoutCredentials !== true || ftl.android.buildType !== 'apk' ||
    ftl.android.gradleCommand !== ':app:toqueVerifyAndStageTestLab -PreactNativeArchitectures=' + cohortAbi ||
    ftl.android.applicationArchivePath !== ftlApp ||
    JSON.stringify(ftl.android.buildArtifactPaths) !== JSON.stringify([
      ftlApp, ftlDir + '/Toque-Certo-QA-instrumentation.apk', ftlDir + '/SHA256SUMS',
    ]) ||
    ftl.environment !== 'preview' || ftl.autoIncrement !== false || ftl.cache?.disabled !== true ||
    ftl.env?.TOQUE_EAS_TESTLAB !== '1' || ftl.env.EXPO_NO_DOTENV !== '1' ||
    ftl.config != null || ftl.ios != null || ftl.channel != null ||
    ftl.resourceClass != null || ftl.android.resourceClass != null ||
    ftl.android.image !== 'sdk-57' || ftl.android.keystoreName != null ||
    ftl.uploadSourceMaps !== false || eas.submit?.['android-cohort-testlab'] != null) {
  errors.push('O perfil Test Lab Android deve gerar apenas o par QA com checksums, sem credenciais nem envio.');
}
for (const [name, profile] of Object.entries(eas.build ?? {})) {
  if (name !== 'android-cohort-testlab' && (profile.env?.TOQUE_EAS_TESTLAB != null || profile.env?.TOQUE_QA_ABI != null)) {
    errors.push('Ativação do pipeline de instrumentos fora do perfil Android QA.');
  }
}

if (errors.length) {
  console.error('Preflight de anúncios REPROVADO:\n- ' + errors.join('\n- '));
  process.exit(1);
}
console.log('Preflight de anúncios aprovado: IDs de produção preservados, sem teste em produção, SKAdNetwork e ATT configurados.');
