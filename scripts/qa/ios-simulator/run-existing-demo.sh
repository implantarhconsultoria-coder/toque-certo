#!/usr/bin/env bash
set -euo pipefail
[[ "$(uname -s)" == Darwin ]]
[[ "$QA_IOS_BUILD_ID" =~ ^[0-9a-f-]{36}$ && "$QA_IOS_ARCHIVE_SHA256" =~ ^[0-9a-f]{64}$ ]]
[[ -n "${EXPO_TOKEN:-}" ]]
W="$(mktemp -d)"
DEVICE=''
cleanup() {
  if [[ -n "$DEVICE" ]]; then
    xcrun simctl shutdown "$DEVICE" >/dev/null 2>&1 || true
    xcrun simctl delete "$DEVICE" >/dev/null 2>&1 || true
  fi
  rm -rf -- "$W"
}
trap cleanup EXIT
trap 'exit 124' TERM INT
limit() { python3 -c 'import subprocess,sys; sys.exit(subprocess.run(sys.argv[2:],timeout=int(sys.argv[1])).returncode)' "$@"; }
limit 150 npx --yes eas-cli@28.5.0 build:download --build-id "$QA_IOS_BUILD_ID" --json --non-interactive > "$W/download.json"
python3 scripts/qa/ios-simulator/verify-existing-demo.py "$W" "$QA_IOS_ARCHIVE_SHA256"
xcrun simctl list -j > "$W/simulators.json"
python3 - "$W/simulators.json" <<'PY' > "$W/choose.txt"
import json,re,sys
d=json.load(open(sys.argv[1]))
available=[x for x in d["runtimes"] if x.get("isAvailable") and ".iOS-" in x["identifier"]]
assert available,"No official iOS runtime installed; do not download new runtime"
rt=max(available,key=lambda x:tuple(map(int,x["version"].split("."))))
candidates=[x for x in d["devicetypes"] if re.fullmatch(r"iPhone (1[5-9]|2[0-9]) Pro Max",x["name"])]
assert candidates,"No supported iPhone Pro Max simulator type found"
preferred=max(candidates,key=lambda x:int(x["name"].split()[1]))
print(rt["identifier"]);print(preferred["identifier"])
PY
DEVICE="$(xcrun simctl create Toque-QA-Demo-Only "$(sed -n '2p' "$W/choose.txt")" "$(sed -n '1p' "$W/choose.txt")")"
[[ "$DEVICE" =~ ^[0-9A-Fa-f-]{36}$ ]]
xcrun simctl boot "$DEVICE"
limit 110 xcrun simctl bootstatus "$DEVICE" -b
xcrun simctl status_bar "$DEVICE" override --time 9:41 || true
xcrun simctl install "$DEVICE" "$W/ToqueCertoQA.app"
xcrun simctl launch "$DEVICE" com.implanta.toquecerto.qa
xcrun --find swift >/dev/null
cat > "$W/ocr.swift" <<'SWIFT'
import Foundation
import Vision
import ImageIO
let file = URL(fileURLWithPath: CommandLine.arguments[1])
let req = VNRecognizeTextRequest()
req.recognitionLevel = .accurate
req.recognitionLanguages = ["pt-BR","en-US"]
try VNImageRequestHandler(url:file,options:[:]).perform([req])
let text = (req.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
let normalized = text.folding(options:[.diacriticInsensitive,.caseInsensitive],locale:Locale(identifier:"pt_BR")).uppercased()
if normalized.contains("TOQUE") && normalized.contains("CERTO") && normalized.contains("JOGAR") { print("IOS_NATIVE_QA_MENU_VISIBLE") }
for line in normalized.split(separator:"\n") {
  if line.contains("PUBLICIDADE") && line.range(of:"\\bTESTE\\b",options:.regularExpression) != nil { print("IOS_DEMO_BANNER_CALLBACK_LABEL_VISIBLE") }
}
SWIFT
mkdir -p qa-output/ios-sim
for iteration in 1 2 3 4 5 6; do
  xcrun simctl io "$DEVICE" screenshot "$W/sim.png" >/dev/null
  limit 20 xcrun swift "$W/ocr.swift" "$W/sim.png" > "$W/proof.log"
  if grep -qxF IOS_NATIVE_QA_MENU_VISIBLE "$W/proof.log" && grep -qxF IOS_DEMO_BANNER_CALLBACK_LABEL_VISIBLE "$W/proof.log"; then
    cat "$W/proof.log"
    cp "$W/sim.png" qa-output/ios-sim/menu-demo.png
    exit 0
  fi
  sleep 6
done
cat "$W/proof.log"
echo IOS_DEMO_BANNER_INCONCLUSIVE_NO_TAPS_NO_CONSENT_OVERRIDE
exit 2
