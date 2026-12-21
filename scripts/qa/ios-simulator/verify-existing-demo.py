import hashlib, json, pathlib, plistlib, re, sys, tarfile

workspace=pathlib.Path(sys.argv[1])
locked=sys.argv[2].lower()
artifact=pathlib.Path(json.loads((workspace/"download.json").read_text())["path"])
assert hashlib.sha256(artifact.read_bytes()).hexdigest()==locked, "Wrong iOS archive hash"
with tarfile.open(artifact, "r:*") as t:
    files=t.getmembers()
    assert 0<len(files)<300 and sum(m.size for m in files)<160_000_000
    for m in files:
        p=pathlib.PurePosixPath(m.name)
        assert p.parts[0]=="ToqueCertoQA.app" and ".." not in p.parts
        assert m.isfile() or m.isdir(), "Unsafe archive entry"
    plist=plistlib.load(t.extractfile("ToqueCertoQA.app/Info.plist"))
    assert plist["CFBundleIdentifier"]=="com.implanta.toquecerto.qa"
    assert plist["CFBundleSupportedPlatforms"]==["iPhoneSimulator"]
    assert plist["CFBundleShortVersionString"]=="1.0.0" and plist["CFBundleVersion"]=="1"
    assert plist["GADApplicationIdentifier"]=="ca-app-pub-3940256099942544~1458002511"
    bundle=t.extractfile("ToqueCertoQA.app/main.jsbundle").read()
    assert b"PUBLICIDADE" in bundle or "PUBLICIDADE · TESTE".encode("utf-16-le") in bundle
    assert b"ca-app-pub-3940256099942544/2934735716" in bundle
    assert b"ca-app-pub-3940256099942544/1712485313" in bundle
    publishers=set(re.findall(rb"ca-app-pub-(\d{16})[~/][0-9]+",bundle))
    publishers|={m.decode("utf-16-le").encode("ascii") for m in re.findall(rb"c\0a\0-\0a\0p\0p\0-\0p\0u\0b\0-\0((?:[0-9]\0){16})[~/]\0(?:[0-9]\0)+",bundle)}
    assert publishers=={b"3940256099942544"}, "Non-demo publisher; do not install"
    t.extractall(path=workspace,filter="data")
print("IOS_QA_ARCHIVE_MENU_AND_GOOGLE_SAMPLE_IDS_VERIFIED")
