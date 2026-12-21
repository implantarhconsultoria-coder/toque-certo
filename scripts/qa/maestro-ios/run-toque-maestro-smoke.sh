#!/usr/bin/env bash
# Local OSS Maestro on a standard public GitHub-hosted macOS arm64 runner only.
# Args: already built simulator .app below RUNNER_TEMP; already booted simulator UDID.
set -euo pipefail
umask 077
phase=prerequisite
trap 'printf "TOQUE_MAESTRO phase=%s result=not_verified\n" "$phase" >&3' ERR
exec 3>&1
test -n "${RUNNER_TEMP:-}"
scratch="$(mktemp -d "$RUNNER_TEMP/toque-ios-maestro.XXXXXX")"
# The only public output is from FD 3 and contains fixed literals. No logs or reports are uploaded.
exec > "$scratch/setup.log" 2>&1
test "${GITHUB_ACTIONS:-}" = true
test "${RUNNER_ENVIRONMENT:-}" = github-hosted
test "${GITHUB_REPOSITORY:-}" = implantarhconsultoria-coder/toque-certo
test "$(uname -s)" = Darwin
test "$(uname -m)" = arm64
test "${TOQUE_PUBLIC_QA_JOB:-}" = true
qa_src="$(cd "$(dirname "$0")" && pwd)"
app="$(cd "$1" && pwd -P)"
case "$app/" in "$RUNNER_TEMP/"*.app/) ;; *) false;; esac
sim="$2"
test "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Info.plist")" = 'com.implanta.toquecerto.qa'
test "$(/usr/libexec/PlistBuddy -c 'Print GADApplicationIdentifier' "$app/Info.plist")" = 'ca-app-pub-3940256099942544~1458002511'
test "$(/usr/libexec/PlistBuddy -c 'Print DTPlatformName' "$app/Info.plist")" = iphonesimulator
phase=simulator_precheck
xcrun simctl list devices booted --json |
  jq -e --arg udid "$sim" 'any(.devices|to_entries[]|select(.key|contains("SimRuntime.iOS"))|.value[]; .udid==$udid and .state=="Booted")' >/dev/null
# Reset exactly the isolated QA target, not other apps or simulator settings.
if xcrun simctl get_app_container "$sim" com.implanta.toquecerto.qa app >/dev/null 2>&1; then
  xcrun simctl uninstall "$sim" com.implanta.toquecerto.qa
fi
xcrun simctl install "$sim" "$app"
phase=tool_download_and_verify
archive="$scratch/maestro.zip"
curl --fail --location --silent --show-error --max-time 240 --proto '=https' \
  https://github.com/mobile-dev-inc/maestro/releases/download/cli-2.14.0/maestro.zip -o "$archive"
printf '%s  %s\n' '8ec4d45b57d8fe1cabac5063fba93fe8badd1b0768a01918be2c192b28b96500' "$archive" |
  shasum -a 256 -c -
unzip -q "$archive" -d "$scratch/distribution"
maestro_bin="$(find "$scratch/distribution" -type f -path '*/bin/maestro' -print -quit)"
test -n "$maestro_bin"
test -x "$maestro_bin"
export MAESTRO_CLI_NO_ANALYTICS=true
export MAESTRO_DISABLE_UPDATE_CHECK=true
export MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true
export MAESTRO_DRIVER_STARTUP_TIMEOUT=60000
unset MAESTRO_CLOUD_API_KEY MAESTRO_API_KEY
export JAVA_HOME="$(/usr/libexec/java_home -v 21 || /usr/libexec/java_home -v 17)"
export PATH="$JAVA_HOME/bin:$PATH"
real_xcodebuild="$(command -v xcodebuild)"
export TOQUE_REAL_XCODEBUILD="$real_xcodebuild"
mkdir -p "$scratch/guard-bin"
cat > "$scratch/guard-bin/xcodebuild" <<'TOQUE_XCODEBUILD_GUARD'
#!/bin/sh
# The pinned CLI may launch its bundled driver with test-without-building. No local target compilation.
case "${1:-}" in
  test-without-building|-version|-showsdks|-checkFirstLaunchStatus) ;;
  *) printf '%s\n' 'TOQUE_GUARD blocked xcodebuild action' >&2; exit 125;;
esac
for arg do
  case "$arg" in -allowProvisioningUpdates|-allowProvisioningDeviceRegistration)
    printf '%s\n' 'TOQUE_GUARD blocked provisioning' >&2; exit 125 ;;
  esac
done
exec "$TOQUE_REAL_XCODEBUILD" "$@"
TOQUE_XCODEBUILD_GUARD
chmod 700 "$scratch/guard-bin/xcodebuild"
export PATH="$scratch/guard-bin:$PATH"
"$maestro_bin" --version | grep -Eq '(^|[^0-9])2\.14\.0([^0-9]|$)'
# Prevent cwd-derived commands/config. Run only two committed YAML flows by explicit name.
cd "$scratch"
for stage in banner reward; do
  phase="$stage"
  dir="$scratch/$stage"
  mkdir -p "$dir"
  # Python initialises an independent process group and stops on a single bounded timeout.
  python3 - "$maestro_bin" "$sim" "$qa_src/toque-maestro-$stage.yaml" "$dir" <<'TOQUE_TIMEOUT'
import os,pathlib,signal,subprocess,sys
exe,sim,flow,dir=sys.argv[1:5]
p=pathlib.Path(dir)
args=[exe,'--device',sim,'--platform','ios','test','--debug-output',str(p/'debug'),flow]
with (p/'runner.log').open('wb') as log:
    proc=subprocess.Popen(args,stdout=log,stderr=subprocess.STDOUT,start_new_session=True)
    try:
        rc=proc.wait(timeout=230)
    except subprocess.TimeoutExpired:
        os.killpg(proc.pid,signal.SIGTERM)
        try: proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid,signal.SIGKILL)
            proc.wait()
        rc=124
sys.exit(rc)
TOQUE_TIMEOUT
  printf 'TOQUE_MAESTRO phase=%s result=verified\n' "$stage" >&3
done
