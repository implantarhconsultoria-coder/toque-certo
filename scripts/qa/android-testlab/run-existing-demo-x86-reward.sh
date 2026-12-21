#!/usr/bin/env bash
set -euo pipefail

readonly BUILD_ID="$QA_BUILD_ID"
readonly APP_SHA="$QA_APP_SHA"
readonly TEST_SHA="$QA_TEST_SHA"
readonly ARCHIVE_SHA="$QA_ARCHIVE_SHA"
[[ "$BUILD_ID" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]]
[[ "$APP_SHA" =~ ^[0-9a-f]{64}$ && "$TEST_SHA" =~ ^[0-9a-f]{64}$ && "$ARCHIVE_SHA" =~ ^[0-9a-f]{64}$ ]]
readonly SDK_IMAGE='system-images;android-35;google_apis;x86_64'
readonly AVD='toque_native_qa'
readonly SERIAL='emulator-5554'
readonly TEST_PACKAGE='com.implanta.toquecerto.qa.test'
readonly QA_TARGET='com.implanta.toquecerto.qa'
readonly TEST_CLASS='com.implanta.toquecerto.qa.test.ToqueDemoSmokeTest'

# No privileged fix-ups, no new service, no network or ACL workaround.
[[ "$(uname -m)" == 'x86_64' && -c /dev/kvm && -r /dev/kvm && -w /dev/kvm ]]
[[ -n "${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}" ]]
SDK="${ANDROID_HOME:-$ANDROID_SDK_ROOT}"
export PATH="$SDK/platform-tools:$SDK/emulator:$PATH"
[[ -x "$SDK/emulator/emulator" ]]
command -v adb >/dev/null
command -v emulator >/dev/null
emulator -accel-check

WORK="$(mktemp -d)"
EMU_PID=''
cleanup() {
  if [[ -n "$EMU_PID" ]]; then
    adb -s "$SERIAL" emu kill >/dev/null 2>&1 || true
    kill "$EMU_PID" >/dev/null 2>&1 || true
  fi
  rm -rf -- "$WORK"
}
trap cleanup EXIT
trap 'exit 124' TERM INT
export ANDROID_AVD_HOME="$WORK/avd"
mkdir "$ANDROID_AVD_HOME"
mapfile -t sdk_bins < <(find "$SDK/cmdline-tools" -type f \( -name sdkmanager -o -name avdmanager \) | sort -V)
sdkmanager=''
avdmanager=''
for item in "${sdk_bins[@]}"; do
  [[ "$item" != */sdkmanager ]] || sdkmanager="$item"
  [[ "$item" != */avdmanager ]] || avdmanager="$item"
done
[[ -x "$sdkmanager" && -x "$avdmanager" ]]
if [[ ! -f "$SDK/system-images/android-35/google_apis/x86_64/package.xml" ]]; then
  # Use the runner’s pre-existing SDK agreements. Abort if Google demands new terms.
  timeout 180 "$sdkmanager" --sdk_root="$SDK" --install "$SDK_IMAGE" </dev/null
fi
[[ -f "$SDK/system-images/android-35/google_apis/x86_64/package.xml" ]]

# Token auto-injected by Expo Workflows, scoped to the runner role.
# A one-shot native test of the existing app+test build, not a rebuild.
[[ -n "${EXPO_TOKEN:-}" ]]
timeout 180 npx --yes eas-cli@28.5.0 build:download --build-id "$BUILD_ID" --all-artifacts --json --non-interactive > "$WORK/download.json"
python3 - "$WORK" "$APP_SHA" "$TEST_SHA" "$ARCHIVE_SHA" <<'PY'
import hashlib, io, json, pathlib, re, sys, tarfile, zipfile
w=pathlib.Path(sys.argv[1])
d=json.loads((w/'download.json').read_text())
app=pathlib.Path(d["path"])
test=pathlib.Path(d["buildArtifacts"])
a=app.read_bytes()
b=test.read_bytes()
assert hashlib.sha256(b).hexdigest()==sys.argv[4], 'Official staged tar SHA-256 mismatch; no installation'
with tarfile.open(test,'r:*') as archive:
    members=archive.getmembers()
    assert len(members)==3 and all(m.isfile() for m in members)
    sums=[m for m in members if pathlib.PurePosixPath(m.name).name=='SHA256SUMS']
    assert len(sums)==1 and sums[0].size<512
    staged=dict((n,h) for h,n in (row.split() for row in archive.extractfile(sums[0]).read().decode('ascii').splitlines()))
    assert staged=={'Toque-Certo-QA-x86_64.apk':sys.argv[2],'Toque-Certo-QA-instrumentation.apk':sys.argv[3]}, 'Staged SHA list mismatch'
    apks=[m for m in members if m.name.endswith('.apk')]
    assert len(apks)==2
    app_apk=[m for m in apks if pathlib.PurePosixPath(m.name).name=='Toque-Certo-QA-x86_64.apk']
    test_apk=[m for m in apks if pathlib.PurePosixPath(m.name).name=='Toque-Certo-QA-instrumentation.apk']
    assert len(app_apk)==len(test_apk)==1 and test_apk[0].size<2000000
    assert hashlib.sha256(archive.extractfile(app_apk[0]).read()).hexdigest()==sys.argv[2]
    b=archive.extractfile(test_apk[0]).read()
with zipfile.ZipFile(io.BytesIO(a)) as apk:
    bundle=apk.read('assets/index.android.bundle')
    publishers=set(re.findall(rb'ca-app-pub-(\d{16})[~/]\d+',bundle))
    assert publishers=={b'3940256099942544'}, "Non-demo app bundle; do not install"
    assert b"TOQUE_QA_REWARD_SDK" in bundle and b"sdk_earned_emitted" in bundle, "Runner requires the new diagnostic app APK"
with zipfile.ZipFile(io.BytesIO(b)) as test:
    dex = [test.read(n) for n in test.namelist() if re.fullmatch(r"classes(?:[0-9]+)?\.dex", n)]
    markers = (b"DEMO_EARNED_LABEL_VISIBLE", b"DEMO_NAMED_CLOSE_VISIBLE", b"DEMO_SAFE_CLOSE_GATE_REACHED")
    assert dex and all(any(marker in part for part in dex) for marker in markers), "Runner requires the new diagnostic instrumentation APK"
for name,data,expected in [('app.apk',a,sys.argv[2]),('instrumentation.apk',b,sys.argv[3])]:
    assert hashlib.sha256(data).hexdigest()==expected, "Exact build artifact hash mismatch: "+name
    (w/name).write_bytes(data)
print('Toque native QA: both exact signed demo APK hashes verified')
PY

# Avoid a piped stdin race: avdmanager alone receives the single negative answer.
timeout 30 "$avdmanager" create avd --name "$AVD" --package "$SDK_IMAGE" --force <<<'no'
adb devices | grep -q "^$SERIAL" && exit 1
emulator -avd "$AVD" -port 5554 -accel on -no-window -no-audio -no-snapshot -no-boot-anim -gpu swiftshader </dev/null >"$WORK/emulator.log" 2>&1 &
EMU_PID=$!
if ! timeout 120 adb -s "$SERIAL" wait-for-device; then tail -20 "$WORK/emulator.log"; exit 1; fi
timeout 120 bash -c 'until [[ "$(adb -s emulator-5554 shell getprop sys.boot_completed | tr -d "\\r")" == 1 ]]; do sleep 2; done'
adb -s "$SERIAL" shell getprop ro.product.cpu.abilist | grep -qw 'x86_64' || { echo 'Official Android image did not boot with native x86_64; no installation'; exit 2; }
aapt2="$(find "$SDK/build-tools" -type f -name aapt2 | sort -V | tail -n 1)"
[[ -x "$aapt2" ]]
"$aapt2" dump badging "$WORK/app.apk" > "$WORK/app-badging"
grep -F "package: name='$QA_TARGET' " "$WORK/app-badging"
grep -F "x86_64" "$WORK/app-badging"
"$aapt2" dump xmltree "$WORK/app.apk" --file AndroidManifest.xml > "$WORK/app-manifest"
grep -A1 -F 'com.google.android.gms.ads.APPLICATION_ID' "$WORK/app-manifest" | grep -q 'ca-app-pub-3940256099942544~3347511713'
"$aapt2" dump badging "$WORK/instrumentation.apk" > "$WORK/test-badging"
grep -F "package: name='$TEST_PACKAGE' " "$WORK/test-badging"
apksigner="$(find "$SDK/build-tools" -type f -name apksigner | sort -V | tail -n 1)"
[[ -x "$apksigner" ]]
for f in app instrumentation; do
  "$apksigner" verify --print-certs "$WORK/$f.apk" > "$WORK/$f-signature"
  grep -Fq 'CN=Android Debug' "$WORK/$f-signature"
  [[ "$(grep -xcF 'Signer #1 certificate SHA-256 digest: fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c' "$WORK/$f-signature" || true)" == 1 ]]
  [[ "$(grep -cE '^Signer #[0-9]+ certificate SHA-256 digest:' "$WORK/$f-signature" || true)" == 1 ]]
done
echo QA_SIGNED_PAIR_AND_OFFICIAL_TAR_PIN_OK
adb -s "$SERIAL" install "$WORK/app.apk"
adb -s "$SERIAL" install -t "$WORK/instrumentation.apk"
adb -s "$SERIAL" shell pm list instrumentation | grep -F "$TEST_PACKAGE/androidx.test.runner.AndroidJUnitRunner (target=$QA_TARGET)"
set +e
timeout 200 adb -s "$SERIAL" shell am instrument -w -e class "$TEST_CLASS#c_voluntaryRewardShowsCreditOnlyAfterSdk" "$TEST_PACKAGE/androidx.test.runner.AndroidJUnitRunner" | tee "$WORK/test.txt"
runner_status=${PIPESTATUS[0]}
set -e
# Filter before storing: no raw SDK log lines, payloads, IDs or process metadata.
adb -s "$SERIAL" logcat -d -s 'ToqueDemoSmoke:I' 'ReactNativeJS:I' '*:S' | sed -nE \
  -e 's/.*((EXPLICIT_APP_OPT_IN_OK|EXPLICIT_COMPLETED_DEMO_CLOSE_OK|DEMO_EARNED_LABEL_VISIBLE|DEMO_NAMED_CLOSE_VISIBLE|DEMO_SAFE_CLOSE_GATE_REACHED|DEMO_REWARD_EXACT_40_NO_SECOND_CTA_OK|MENU_OR_PRIVACY_GATE_INCONCLUSIVE|DAILY_BASE_ACTION_NOT_OBSERVED|REWARDED_OPT_IN_NOT_OBSERVED|REWARDED_OPT_IN_NOT_CLICKABLE|REWARD_UNAVAILABLE_ALERT_NOT_DISMISSED|REWARD_NO_FILL_ZERO_AND_CTA_STILL_AVAILABLE|REWARD_INCOMPLETE_ZERO_AND_CTA_STILL_AVAILABLE|REWARDED_SDK_COMPLETION_OR_EXPLICIT_CLOSE_NOT_OBSERVED))$/\1/p' \
  -e 's/.*(\[TOQUE_QA_REWARD_SDK\] (request|loaded|load_failed|load_timeout|show_requested|show_unavailable|show_failed|opened|sdk_show_called|sdk_earned_emitted|reward|closed|eligible_on_close|not_eligible_on_close))$/\1/p' > "$WORK/reward.log"
cat "$WORK/reward.log"
[[ "$runner_status" == 0 ]]
[[ "$(grep -xcF 'OK (1 test)' "$WORK/test.txt" || true)" == 1 ]]
# Require exactly one accepted SDK reward, one eligible close, and one wallet proof.
for proof in 'EXPLICIT_APP_OPT_IN_OK' \
  '[TOQUE_QA_REWARD_SDK] sdk_show_called' '[TOQUE_QA_REWARD_SDK] reward' \
  '[TOQUE_QA_REWARD_SDK] closed' '[TOQUE_QA_REWARD_SDK] eligible_on_close' \
  'DEMO_REWARD_EXACT_40_NO_SECOND_CTA_OK'; do
  [[ "$(grep -xcF "$proof" "$WORK/reward.log" || true)" == 1 ]] || { echo 'REWARD_PROOF_INCONCLUSIVE: expected exactly one of each positive event'; exit 3; }
done
# Guard against an otherwise-ambiguous run with a known abort or contradictory show result.
if grep -Eq '^((MENU_OR_PRIVACY_GATE_INCONCLUSIVE|DAILY_BASE_ACTION_NOT_OBSERVED|REWARDED_OPT_IN_NOT_OBSERVED|REWARDED_OPT_IN_NOT_CLICKABLE|REWARD_UNAVAILABLE_ALERT_NOT_DISMISSED|REWARD_NO_FILL_ZERO_AND_CTA_STILL_AVAILABLE|REWARD_INCOMPLETE_ZERO_AND_CTA_STILL_AVAILABLE|REWARDED_SDK_COMPLETION_OR_EXPLICIT_CLOSE_NOT_OBSERVED)|\[TOQUE_QA_REWARD_SDK\] (show_unavailable|show_failed|not_eligible_on_close))$' "$WORK/reward.log"; then
  echo 'REWARD_PROOF_INCONCLUSIVE: abort or failed show'
  exit 3
fi
# The real raw SDK event is allowed to duplicate, but at least one must precede acceptance.
awk '
 /^\[TOQUE_QA_REWARD_SDK\] sdk_show_called$/ { show=NR }
 /^\[TOQUE_QA_REWARD_SDK\] sdk_earned_emitted$/ && !raw { raw=NR }
 /^\[TOQUE_QA_REWARD_SDK\] reward$/ { accepted=NR }
 /^\[TOQUE_QA_REWARD_SDK\] closed$/ { closed=NR }
 /^\[TOQUE_QA_REWARD_SDK\] eligible_on_close$/ { eligible=NR }
 /^DEMO_REWARD_EXACT_40_NO_SECOND_CTA_OK$/ { wallet=NR }
 END { exit !(show && show < raw && raw < accepted && accepted < closed && closed < eligible && eligible < wallet) }
' "$WORK/reward.log" || { echo 'REWARD_PROOF_INCONCLUSIVE: incomplete SDK event order'; exit 3; }
echo TOQUE_DEMO_REAL_REWARD_GATE_PASSED
