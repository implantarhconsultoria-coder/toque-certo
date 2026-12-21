#!/usr/bin/env bash
set -euo pipefail
umask 077
phase=context
trap 'printf "TOQUE_EAS_TESTLAB phase=%s blocked\n" "$phase" >&2' ERR
[[ "${EAS_BUILD:-}" == true && "${EAS_BUILD_PLATFORM:-}" == android &&
   "${EAS_BUILD_RUNNER:-}" == eas-build &&
   "${EAS_BUILD_PROFILE:-}" == android-cohort-testlab && "${TOQUE_EAS_TESTLAB:-}" == 1 &&
   "${EAS_BUILD_PROJECT_ID:-}" == a7a30eae-0f98-4ca8-bee7-61ad009e8493 ]]
abi="${TOQUE_QA_ABI:-arm64-v8a}"
case "$abi" in
  arm64-v8a) file_abi=arm64 ;;
  x86_64) file_abi=x86_64 ;;
  *) echo 'UNSUPPORTED_TOQUE_QA_ABI' >&2; exit 1 ;;
esac
apk_name="Toque-Certo-QA-$file_abi.apk"
phase=find_native_outputs
base=android/app/build/outputs
app="$base/apk/release/app-release.apk"
testapk="$base/apk/androidTest/release/app-release-androidTest.apk"
verified="$base/toque-testlab-verified"
test ! -e "$verified"
test -s "$app"
test -s "$testapk"
test "$(( $(stat -c%s "$app") + $(stat -c%s "$testapk") ))" -le 80000000
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
test -n "$sdk"
bt="$sdk/build-tools/36.0.0"
test -x "$bt/aapt" && test -x "$bt/apksigner" && test -x "$bt/zipalign"
phase=verify_signed_pair
"$bt/zipalign" -c -P 16 4 "$app"
python3 scripts/qa/android-testlab/verify-testlab-pair.py "$bt/aapt" "$bt/apksigner" "$app" "$testapk" "$abi"
phase=stage_verified_pair
# This directory is excluded from EAS artifact patterns until the final atomic rename.
holding="$(mktemp -d "$base/.toque-testlab-hold.XXXXXX")"
trap 'if [ -n "${holding:-}" ] && [ -d "$holding" ]; then rm -rf -- "$holding"; fi' EXIT
install -m 0644 "$app" "$holding/$apk_name"
install -m 0644 "$testapk" "$holding/Toque-Certo-QA-instrumentation.apk"
(
  cd "$holding"
  sha256sum "$apk_name" Toque-Certo-QA-instrumentation.apk > SHA256SUMS
  sha256sum --quiet -c SHA256SUMS
)
mv -T "$holding" "$verified"
holding=
printf 'TOQUE_EAS_TESTLAB phase=pair_verified_staged result=ready_not_run\n'
