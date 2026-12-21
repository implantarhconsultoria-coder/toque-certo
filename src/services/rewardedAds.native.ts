// Anúncios premiados para iOS e Android; a versão web não exibe anúncios.
// Este candidato só permite unidades oficiais de teste do Google.
import { Alert, AppState, Platform } from 'react-native';
import { toMicros, type AdEventKind, type AdPlatform } from './adMetrics';
import { RewardedController, type RecordExtras } from './rewardedController';
import { newId, recordAdEvent, startAdTelemetryLifecycle } from './adTelemetry';

export function rewardedAdsAvailable(): boolean {
  // Neste candidato, só o QA com IDs de teste pode chegar ao SDK.
  if (process.env.EXPO_PUBLIC_ADS_QA_ONLY !== '1' ||
      process.env.EXPO_PUBLIC_ADS_ENABLED !== 'true' ||
      process.env.EXPO_PUBLIC_ADMOB_USE_TEST_IDS !== '1') return false;
  return Platform.OS === 'ios' || Platform.OS === 'android';
}

export const usingTestAds = process.env.EXPO_PUBLIC_ADS_QA_ONLY === '1' &&
  process.env.EXPO_PUBLIC_ADS_ENABLED === 'true' && process.env.EXPO_PUBLIC_ADMOB_USE_TEST_IDS === '1';

const qaRewardDiagnosticsEnabled = Platform.OS === 'android' && usingTestAds &&
  process.env.EXPO_PUBLIC_AD_DIAGNOSTICS === '1';
const qaRewardCategories: ReadonlySet<string> = new Set([
  'request', 'loaded', 'load_failed', 'load_timeout',
  'show_requested', 'show_unavailable', 'show_failed', 'opened', 'reward', 'closed',
  'sdk_show_called', 'sdk_earned_emitted', 'eligible_on_close', 'not_eligible_on_close',
]);

/** Local QA markers only. Never include ad events for impression/click, IDs or SDK payloads. */
function qaRewardTrace(category: string): void {
  if (!qaRewardDiagnosticsEnabled || !qaRewardCategories.has(category)) return;
  try { console.info('[TOQUE_QA_REWARD_SDK] ' + category); } catch { /* no gameplay effect */ }
}

function sdk(): any {
  return require('react-native-google-mobile-ads');
}

/** Banner shares the same UMP/ATT/SDK gate as rewarded; web never reaches it. */
export async function prepareDemoBanner(): Promise<typeof import('react-native-google-mobile-ads') | null> {
  if (!rewardedAdsAvailable()) return null;
  try { return await prepare() && !privacyEditing && consentAllowed ? sdk() : null; }
  catch { return null; }
}

function reportFailure(stage: string, error?: unknown): void {
  const detail = error as { code?: string; message?: string } | undefined;
  const code = detail?.code || stage;
  let message = 'Não foi possível carregar o vídeo. Tente novamente mais tarde.';
  if (code.includes('no-fill')) message = 'Não há vídeo disponível do anunciante neste momento.';
  if (code.includes('network')) message = 'Não foi possível conectar ao serviço de anúncios. Confira sua conexão.';
  if (code.includes('consentimento')) message = 'Os anúncios dependem da sua escolha de privacidade. Tente novamente.';
  // O código permite diagnosticar a falha real no aparelho, sem expor credenciais.
  Alert.alert('Vídeo indisponível', `${message}\n\nCódigo: ${code}\n${detail?.message || stage}`);
}

/** ATT no iOS após o UMP (ordem recomendada pelo Google). Recusa é válida e não bloqueia. */
async function requestTrackingIfNeeded(): Promise<void> {
  if (Platform.OS !== 'ios') return;
  try {
    if (AppState.currentState !== 'active') {
      const active = await new Promise<boolean>(resolve => {
        const timer = setTimeout(() => { sub.remove(); resolve(false); }, 15_000);
        const sub = AppState.addEventListener('change', s => {
          if (s === 'active') { clearTimeout(timer); sub.remove(); resolve(true); }
        });
      });
      if (!active) return;
    }
    const tracking = require('expo-tracking-transparency');
    const current = await tracking.getTrackingPermissionsAsync();
    if (current.status === 'undetermined') await tracking.requestTrackingPermissionsAsync();
  } catch {
    // Sem ATT o SDK continua funcionando com anúncios sem IDFA.
  }
}

let sdkInitialized = false;
let privacyEditing = false;
let refreshConsent = true;
let consentAllowed = false;
let nextConsentAttemptAt = 0;
let privacyEpoch = 0;
let preparing: Promise<boolean> | null = null;
const bannerInvalidation = new Set<() => void>();

/** An already mounted native banner must disappear when consent changes. */
export function onBannerConsentInvalidated(listener: () => void): () => void {
  bannerInvalidation.add(listener);
  return () => { bannerInvalidation.delete(listener); };
}

function revokeBannerDisplay(): void {
  for (const listener of bannerInvalidation) {
    try { listener(); } catch { /* other consumers must still be invalidated */ }
  }
}

function stillAllowed(epoch: number): boolean {
  return !privacyEditing && epoch === privacyEpoch;
}

/** Revalidate UMP on each new placement; never treat SDK init as consent. */
function prepare(): Promise<boolean> {
  if (privacyEditing || Date.now() < nextConsentAttemptAt) return Promise.resolve(false);
  if (preparing) return preparing;
  const epoch = privacyEpoch;
  preparing = (async () => {
    const ads = sdk();
    try {
      const consent = refreshConsent
        ? await ads.AdsConsent.gatherConsent()
        : await ads.AdsConsent.getConsentInfo();
      if (!stillAllowed(epoch)) return false;
      refreshConsent = false;
      consentAllowed = consent.canRequestAds === true;
      if (!consentAllowed) {
        revokeBannerDisplay();
        controller?.invalidate();
        return false;
      }
      if (sdkInitialized) return true;
      await requestTrackingIfNeeded();
      if (!stillAllowed(epoch)) return false;
      // Demo units are already test ads: do not put device identifiers in this bundle.
      await ads.default().initialize();
      sdkInitialized = true;
      return stillAllowed(epoch);
    } catch (error) {
      if (stillAllowed(epoch)) {
        // Fail closed on an unverified choice; do not reuse status after a failed refresh.
        refreshConsent = true;
        consentAllowed = false;
        nextConsentAttemptAt = Date.now() + 15_000;
        revokeBannerDisplay();
        controller?.invalidate();
      }
      throw error;
    }
  })().finally(() => { preparing = null; });
  return preparing;
}

let controller: RewardedController | null = null;

function getController(): RewardedController {
  if (controller) return controller;
  if (!rewardedAdsAvailable()) throw new Error('ads_disabled');
  const ads = sdk();
  const platform = Platform.OS as AdPlatform;
  const adUnitId = ads.TestIds.REWARDED;
  controller = new RewardedController({
    // Sem requestNonPersonalizedAdsOnly: o SDK aplica a escolha registrada pelo UMP (TCF).
    // Forçar anúncios não personalizados para todos reduzia o leilão e o eCPM.
    createAd: () => {
      if (privacyEditing || !consentAllowed) throw new Error('consentimento-pendente');
      const nativeAd = ads.RewardedAd.createForAdRequest(adUnitId);
      if (!qaRewardDiagnosticsEnabled) return nativeAd;
      return {
        load: () => nativeAd.load(),
        show: () => { qaRewardTrace('sdk_show_called'); return nativeAd.show(); },
        addAdEventListener: (type: string, listener: (payload?: unknown) => void) => nativeAd.addAdEventListener(type, (payload: unknown) => {
          if (type === ads.RewardedAdEventType.EARNED_REWARD) qaRewardTrace('sdk_earned_emitted');
          listener(payload);
        }),
      };
    },
    events: {
      LOADED: ads.RewardedAdEventType.LOADED,
      EARNED_REWARD: ads.RewardedAdEventType.EARNED_REWARD,
      ERROR: ads.AdEventType.ERROR,
      OPENED: ads.AdEventType.OPENED,
      CLOSED: ads.AdEventType.CLOSED,
      PAID: ads.AdEventType.PAID,
      IMPRESSION: ads.AdEventType.IMPRESSION,
      CLICKED: ads.AdEventType.CLICKED,
    },
    prepare,
    toMicros,
    newId,
    record: (kind: AdEventKind, adInstanceId: string, extras?: RecordExtras) => {
      qaRewardTrace(kind);
      recordAdEvent({ kind, adInstanceId, format: 'rewarded', platform, adUnitId, test: usingTestAds, ...extras });
    },
    onUserFacingFailure: reportFailure,
  });
  return controller;
}

/** Inicia consentimento, SDK e o primeiro pré-carregamento (chamado ao abrir o app). */
export function startAds(): void {
  if (!rewardedAdsAvailable()) return;
  startAdTelemetryLifecycle();
  try { void getController().preload('app_start'); } catch { /* SDK ausente */ }
}

/** Pré-carrega para que o vídeo abra na hora em que o jogador pedir. Nunca exibe. */
export function preloadRewardedAd(placement?: string): void {
  if (!rewardedAdsAvailable()) return;
  try { void getController().preload(placement); } catch { /* SDK ausente */ }
}

/** Só concede recompensa após evento EARNED_REWARD do SDK. */
export async function showRewardedAd(placement = 'desconhecido'): Promise<boolean> {
  if (!rewardedAdsAvailable()) return false;
  try {
    const eligible = await getController().show(placement);
    qaRewardTrace(eligible ? 'eligible_on_close' : 'not_eligible_on_close');
    return eligible;
  } catch (error) {
    reportFailure('inicializacao', error);
    // Sem SDK ou sem anúncio disponível: não bloquear o jogo e não dar recompensa.
    return false;
  }
}

/** Permite rever as escolhas UMP e descarta anúncios carregados com a escolha anterior. */
export async function showAdPrivacyOptions(): Promise<void> {
  if (!rewardedAdsAvailable() || privacyEditing || controller?.status().presenting) return;
  privacyEditing = true;
  privacyEpoch++;
  refreshConsent = true;
  consentAllowed = false;
  nextConsentAttemptAt = 0;
  revokeBannerDisplay();
  controller?.invalidate();
  try {
    // Evita concorrer com a solicitação inicial de consentimento.
    if (preparing) await preparing.catch(() => false);
    const ads = sdk();
    const info = await ads.AdsConsent.getConsentInfo();
    if (info.privacyOptionsRequirementStatus !== 'REQUIRED') {
      const message = info.privacyOptionsRequirementStatus === 'NOT_REQUIRED'
        ? 'Não há opções adicionais exigidas para sua região neste momento.'
        : 'Não foi possível confirmar suas opções de privacidade. Tente novamente.';
      Alert.alert('Privacidade dos anúncios', message);
      return;
    }
    await ads.AdsConsent.showPrivacyOptionsForm();
  } catch (error) {
    reportFailure('privacidade', error);
  } finally {
    privacyEditing = false;
    preloadRewardedAd('privacidade');
  }
}
