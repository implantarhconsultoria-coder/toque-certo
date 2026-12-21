#!/usr/bin/env bash
# Optional follow-up for an approved, disposable macOS 26 CI checkout. Do not run on the product checkout.
set -euo pipefail
source_dir="$(cd "$1" && pwd)"
qa_files="$(cd "$2" && pwd)"
results="$(cd "$3" && pwd)"
: "${RUNNER_TEMP:?use isolated GitHub Actions runner}"
case "$source_dir/" in "$RUNNER_TEMP/"*) ;; *) echo 'source not in disposable checkout' >&2; exit 1;; esac
case "$results/" in "$RUNNER_TEMP/"*) ;; *) echo 'xcresult must remain in private runner scratch' >&2; exit 1;; esac
export EXPO_PUBLIC_ADS_QA_ONLY=1 EXPO_PUBLIC_ADS_ENABLED=true EXPO_PUBLIC_ADMOB_USE_TEST_IDS=1
export EXPO_PUBLIC_AD_DIAGNOSTICS=1 EXPO_PUBLIC_AD_TELEMETRY_REMOTE=0 EXPO_NO_TELEMETRY=1 EXPO_NO_DOTENV=1 CI=1
cd "$source_dir"
# Call after the existing QA lockfile install, Expo prebuild (iOS only), and pod install.
test -d ios/Pods
grep -qF 'TestIds.BANNER' src/components/AdFooter.native.tsx
grep -qF 'TestIds.REWARDED' src/services/rewardedAds.native.ts
if grep -Eq 'ca-app-pub-' src/components/AdFooter.native.tsx src/services/rewardedAds.native.ts; then exit 1; fi
p="$(find ios -maxdepth 1 -name '*.xcodeproj' -print -quit)"
w="$(find ios -maxdepth 1 -name '*.xcworkspace' -print -quit)"
test -n "$p" && test -n "$w"
ruby "$qa_files/add-toque-demo-qa-target.rb" "$p" "$qa_files/ToqueDemoAdsUITests.swift"
sim="$(xcrun simctl list devices available --json | jq -r '[.devices | to_entries | sort_by(.key) | reverse | .[] | select(.key | contains("SimRuntime.iOS")) | .value[] | select(.isAvailable and (.name | startswith("iPhone "))) | .udid][0] // empty')"
test -n "$sim"
xcrun simctl boot "$sim"
trap 'xcrun simctl shutdown "$sim" >/dev/null 2>&1 || true' EXIT
xcrun simctl bootstatus "$sim" -b
export NODE_ENV=production
xc=(xcodebuild -workspace "$w" -scheme ToqueDemoSmoke -configuration Release -sdk iphonesimulator -destination "id=$sim" -derivedDataPath "$RUNNER_TEMP/toque-xcuitest" -parallel-testing-enabled NO CODE_SIGNING_ALLOWED=NO)
"${xc[@]}" -quiet build-for-testing > "$results/build.log" 2>&1 || { echo "INCONCLUSIVO: build-for-testing failed (runner-private log)"; exit 1; }
app="$(find "$RUNNER_TEMP/toque-xcuitest/Build/Products/Release-iphonesimulator" -maxdepth 1 -name '*.app' ! -name '*Runner.app' -print -quit)"
test -n "$app"
test "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Info.plist")" = 'com.implanta.toquecerto.qa'
test "$(/usr/libexec/PlistBuddy -c 'Print GADApplicationIdentifier' "$app/Info.plist")" = 'ca-app-pub-3940256099942544~1458002511'
# Only now may XCTest launch the app and use Google sample units. Never upload raw logs or xcresult publicly.
"${xc[@]}" -quiet -resultBundlePath "$results/toque-ui.xcresult" test-without-building > "$results/test.log" 2>&1 || {
  echo "INCONCLUSIVO OU FALHA: XCUI failed; review runner-private evidence before release."
  exit 1
}
xcrun xcresulttool get test-results summary --path "$results/toque-ui.xcresult" \
  | jq -e '(.passedTests // 0)==1 and (.failedTests // 0)==0 and (.skippedTests // 0)==0' >/dev/null
echo 'PASS: iOS demo native banner load + explicit rewarded opt-in + 40 coins persisted; simulator only.'
