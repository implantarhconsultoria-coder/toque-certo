import hashlib
import re
import subprocess
import struct
import sys
import zipfile

aapt, signer, app, test = sys.argv[1:5]
abi = sys.argv[5] if len(sys.argv) == 6 else "arm64-v8a"
if abi not in {"arm64-v8a", "x86_64"}:
    raise SystemExit("UNKNOWN_QA_ABI")
demo = b"ca-app-pub-3940256099942544"
demo_android_app_id = demo + b"~3347511713"
app_id = "com.implanta.toquecerto.qa"
test_id = app_id + ".test"

def require(condition, fixed):
    if not condition:
        raise SystemExit(fixed)

def inspect(cmd):
    return subprocess.check_output(cmd, text=True, stderr=subprocess.STDOUT)

def attrs(xml, element):
    line_list = xml.splitlines()
    found = []
    for i, line in enumerate(line_list):
        if not re.match(r"^\s*E: " + re.escape(element) + r"(?:\s|$)", line):
            continue
        depth = len(line) - len(line.lstrip())
        node = {}
        for child in line_list[i+1:]:
            if len(child) - len(child.lstrip()) <= depth:
                break
            m = re.match(r'\s*A: ([^\s(=]+)(?:\([^)]*\))?="([^"]*)"', child)
            if m:
                node[m.group(1)] = m.group(2)
        found.append(node)
    return found

def cert(path):
    report = inspect([signer, "verify", "--print-certs", path])
    digests = re.findall(r"^Signer #\d+ certificate SHA-256 digest: ([a-fA-F0-9]{64})$", report, re.M)
    require(len(digests) == 1, "SIGNER_NOT_SINGLE_VALID")
    require("CN=Android Debug" in report, "NOT_DEBUG_SIGNER")
    return digests[0].lower()

app_xml = inspect([aapt, "dump", "xmltree", app, "AndroidManifest.xml"])
test_xml = inspect([aapt, "dump", "xmltree", test, "AndroidManifest.xml"])
for xml, identity in [(app_xml, app_id), (test_xml, test_id)]:
    badging = inspect([aapt, "dump", "badging", app if identity == app_id else test])
    require(re.search(r"^package: name='" + re.escape(identity) + r"'", badging, re.M) is not None, "NOT_QA_PACKAGE")
    require(len(attrs(xml, "manifest")) == 1, "INVALID_MANIFEST")
    if identity == app_id:
        require(not re.search(r"^application-debuggable", badging, re.M), "METRO_DEBUGGABLE_APP")
meta = [item for item in attrs(app_xml, "meta-data") if
        item.get("android:name") == "com.google.android.gms.ads.APPLICATION_ID"]
require(len(meta) == 1 and meta[0].get("android:value", "").encode() == demo_android_app_id, "NOT_DEMO_ANDROID_APP_ID")
instr = attrs(test_xml, "instrumentation")
require(len(instr) == 1 and instr[0].get("android:targetPackage") == app_id and
        instr[0].get("android:name") == "androidx.test.runner.AndroidJUnitRunner", "INVALID_QA_RUNNER_TARGET")
require(not attrs(app_xml, "instrumentation"), "INSTRUMENTATION_IN_APP_APK")
require(cert(app) == cert(test), "APK_SIGNERS_DIFFER")

id_pattern = re.compile(rb"ca-app-pub-\d+[~/]\d+")
# Bundled UMP SDK has one documentation example inside its thrown-error string, not a live setting.
# Lock the entire sample error, not an ad ID, and only for a DEX file. Never exempt manifest/assets.
ump_hint = b"The UMP SDK requires a valid application ID"
ump_error_sha256 = "7121f2caccedfcdd194f266e234fde694a907dbe8b4790e59470f217d0f3675b"

def ads_literals_safe(name, data):
    for match in id_pattern.finditer(data):
        if match.group().startswith((demo + b"/", demo + b"~")):
            continue
        if name.endswith(".dex"):
            start = data.rfind(ump_hint, max(0, match.start() - 1024), match.start())
            end = data.find(b"\0", match.end(), match.end() + 1024)
            if start >= 0 and end > start and hashlib.sha256(data[start:end]).hexdigest() == ump_error_sha256:
                continue
        return False
    return True
with zipfile.ZipFile(app) as apk:
    require(apk.testzip() is None, "APP_BAD_ZIP_CRC")
    names = set(apk.namelist())
    for native in ("libhermesvm.so", "libreactnative.so"):
        expected_native_path = f"lib/{abi}/{native}"
        require(expected_native_path in names, "EXPECTED_QA_ABI_LIBRARY_MISSING")
        with apk.open(expected_native_path) as binary:
            header = binary.read(20)
        require(len(header) >= 20 and header[:6] == b"\x7fELF\x02\x01" and
                struct.unpack_from("<H", header, 18)[0] == {"arm64-v8a": 183, "x86_64": 62}[abi],
                "QA_ELF_ABI_MISMATCH")
    require("assets/index.android.bundle" in names, "NO_EMBEDDED_METRO_BUNDLE")
    bundle = apk.read("assets/index.android.bundle")
    require(bundle[:8] == bytes.fromhex("c61fbc03c103191f"), "NO_EMBEDDED_HERMES_BYTECODE")
    for name in sorted(names):
        if name.endswith((".dex", ".so")) or name.startswith("assets/") or name == "AndroidManifest.xml":
            require(ads_literals_safe(name, apk.read(name)), "NON_DEMO_AD_ID_FOUND")
    require(ads_literals_safe("AndroidManifest.xml", app_xml.encode()), "NON_DEMO_MANIFEST_ID")
with zipfile.ZipFile(test) as apk:
    require(apk.testzip() is None and "classes.dex" in apk.namelist(), "TEST_APK_INVALID")
print(f"TOQUE_ANDROID_PAIR identity=qa androidRunner=ok signer=matched abi={abi} hermes=embedded ads=demo")
