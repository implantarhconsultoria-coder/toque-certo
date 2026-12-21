#!/usr/bin/env bash
set -euo pipefail
# npm invokes this for all EAS profiles; for every pre-existing profile it's a true no-op.
[[ "${EAS_BUILD_PROFILE:-}" == android-cohort-testlab ]] || exit 0
umask 077
phase=verify_context
trap 'printf "TOQUE_EAS_TESTLAB phase=%s blocked\n" "$phase" >&2' ERR
[[ "${EAS_BUILD:-}" == true && "${EAS_BUILD_PLATFORM:-}" == android &&
   "${EAS_BUILD_RUNNER:-}" == eas-build && "${TOQUE_EAS_TESTLAB:-}" == 1 ]]
[[ "${EAS_BUILD_PROJECT_ID:-}" == a7a30eae-0f98-4ca8-bee7-61ad009e8493 ]]
[[ "${EXPO_PUBLIC_ADS_QA_ONLY:-}" == 1 && "${EXPO_PUBLIC_ADS_ENABLED:-}" == true &&
   "${EXPO_PUBLIC_ADMOB_USE_TEST_IDS:-}" == 1 && "${EXPO_PUBLIC_AD_TELEMETRY_REMOTE:-}" == 0 &&
   "${EXPO_NO_DOTENV:-}" == 1 && -z "${EXPO_PUBLIC_SUPABASE_URL:-}" &&
   -z "${EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY:-}" && -z "${EXPO_PUBLIC_SUPABASE_ANON_KEY:-}" ]]
# Prebuild occurred already. Don't run npm install, Expo prebuild or Gradle again.
test -f android/app/build.gradle
test ! -e android/app/src/androidTest
test ! -e android/app/build/outputs/toque-testlab-verified
test -x ./node_modules/.bin/expo
phase=verify_source
printf '%s\n' \
  '61bb2ef7681a9397e3c277f0b951213729e130883aebc77bd0c4abfc59fe0f74  src/services/rewardedAds.native.ts' \
  'eae677662a5e0ba398be8f5d8e23d241d64ee234b5ea8e381a7def216454f371  scripts/qa/android-testlab/ToqueDemoSmokeTest.java' \
  'cb657095cb158d5221344a05605181b747c9da3642fa0fbfd512db40c63f9013  scripts/qa/android-testlab/run-existing-demo-x86-reward.sh' \
  '2f06c8805be612baae45953afc3007dbf5237bc13e226c83457649cadc74dc45  src/components/AdFooter.native.tsx' \
  '5f18fcfe773bc4178b32cc600f73bf22e47740d4722809831cfa49a67a17a333  tests/ads-demo-isolation.test.mjs' | sha256sum -c -
phase=verify_resolved_config
./node_modules/.bin/expo config --type public --json | node scripts/qa/android-testlab/eas-verify-config.cjs
phase=verify_offline_suite
npm run test:logic
npm run preflight:ads
phase=install_instrumentation
if grep -Fq 'scripts/qa/android-testlab/testlab.gradle' android/app/build.gradle; then
  printf 'TOQUE_EAS_TESTLAB phase=duplicate_instrumentation blocked\n' >&2
  exit 3
fi
qa_src=scripts/qa/android-testlab
dst=android/app/src/androidTest/java/com/implanta/toquecerto/qa/test
install -d "$dst"
install -m 0644 "$qa_src/ToqueDemoSmokeTest.java" "$dst/ToqueDemoSmokeTest.java"
printf '\napply from: rootProject.file("../scripts/qa/android-testlab/testlab.gradle")\n' >> android/app/build.gradle
printf 'TOQUE_EAS_TESTLAB phase=hook_ready\n'
