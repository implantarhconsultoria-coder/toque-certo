#!/usr/bin/env python3
"""Verify the existing demo-only Toque simulator archive or its exact extracted app.
Offline, read-only, Python 3.9+. Does not extract, install, run, download, or submit.
"""
import hashlib, json, os, pathlib, plistlib, re, stat, subprocess, sys, tarfile

APP = "ToqueCertoQA.app"
MAX_FILES, MAX_BYTES = 129, 160_000_000
CORE = {"Info.plist", "main.jsbundle", "ToqueCertoQA", "_CodeSignature/CodeResources"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(b):
    return hashlib.sha256(b).hexdigest()


def digest_file(p):
    h = hashlib.sha256()
    with p.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def frow(name, mode, content):
    return [name, "F", int(bool(mode & 0o111)), len(content), sha(content)]


def valid_name(path):
    p = pathlib.PurePosixPath(path)
    require(path and "\\" not in path and p.as_posix() == path and
            not p.is_absolute() and all(part not in (".", "..") for part in p.parts),
            "Archive or bundle path is not canonical")


def from_tar(tar, archive_sha):
    st = tar.lstat()
    require(stat.S_ISREG(st.st_mode) and st.st_size == 21021264, "Expected official compressed archive size")
    require(digest_file(tar) == archive_sha, "Exact official archive checksum mismatch")
    rows, core, seen, size = [], {}, set(), 0
    with tarfile.open(tar, "r:gz") as t:
        for e in t:
            if e.name == APP:
                require(e.isdir() and APP not in seen, "Invalid or duplicate .app root")
                seen.add(APP)
                continue
            require(e.name.startswith(APP + "/"), "Archive entry outside exact .app")
            p = e.name[len(APP) + 1:]
            valid_name(p)
            require(e.name not in seen and len(rows) < MAX_FILES, "Duplicate or excess archive entry")
            seen.add(e.name)
            if e.isdir():
                rows.append([p, "D"])
            else:
                require(e.isfile() and not e.issparse(), "Only real directory and file entries allowed")
                size += e.size
                require(size <= MAX_BYTES, "Archive unpacking cap exceeded")
                f = t.extractfile(e)
                require(f is not None, "Missing archive data")
                b = f.read()
                require(len(b) == e.size, "Truncated uncompressed archive entry")
                rows.append(frow(p, e.mode, b))
                if p in CORE:
                    core[p] = b
    require(APP in seen, "Missing exact .app root")
    return rows, core


def from_directory(root):
    require(root.name == APP and stat.S_ISDIR(root.lstat().st_mode), "Expected real exact .app directory")
    base_dev = root.lstat().st_dev
    rows, core, size = [], {}, 0
    todo = [root]
    while todo:
        for fp in todo.pop().iterdir():
            p = fp.relative_to(root).as_posix()
            valid_name(p)
            st = fp.lstat()
            require(st.st_dev == base_dev and len(rows) < MAX_FILES, "Mounted or excess bundle entry")
            if stat.S_ISDIR(st.st_mode):
                rows.append([p, "D"])
                todo.append(fp)
            else:
                require(stat.S_ISREG(st.st_mode) and st.st_nlink == 1, "Bundle links or special file forbidden")
                size += st.st_size
                require(size <= MAX_BYTES, "Bundle size cap exceeded")
                b = fp.read_bytes()
                require(len(b) == st.st_size, "Bundle entry changed")
                rows.append(frow(p, st.st_mode, b))
                if p in CORE:
                    core[p] = b
    return rows, core


def verify(rows, core, tree_sha):
    norm = json.dumps(sorted(rows), ensure_ascii=True, separators=(",", ":")).encode("ascii")
    require(len(rows) == MAX_FILES and sha(norm) == tree_sha, "Exact signed .app file-tree checksum mismatch")
    require(CORE == set(core) and core["_CodeSignature/CodeResources"], "Native signature data missing")
    p = plistlib.loads(core["Info.plist"])
    expected = {
        "CFBundleIdentifier": "com.implanta.toquecerto.qa",
        "CFBundleExecutable": "ToqueCertoQA",
        "CFBundleSupportedPlatforms": ["iPhoneSimulator"],
        "DTPlatformName": "iphonesimulator",
        "CFBundleShortVersionString": "1.0.0",
        "CFBundleVersion": "1",
        "GADApplicationIdentifier": "ca-app-pub-3940256099942544~1458002511",
    }
    require(all(p.get(k) == v for k, v in expected.items()), "Wrong platform/app/build or demo app ID")
    bundle = core["main.jsbundle"]
    publisher = "3940256099942544"
    ids = ["ca-app-pub-" + publisher + "/2934735716", "ca-app-pub-" + publisher + "/1712485313"]
    require(all(i.encode("ascii") in bundle for i in ids), "Missing official iOS banner/reward samples")
    require("PUBLICIDADE · TESTE".encode("utf-16-le") in bundle, "Missing explicit demo callback label")
    pubs = set(re.findall(rb"ca-app-pub-(\d{16})[~/][0-9]+", bundle))
    utf16 = re.findall(rb"c\0a\0-\0a\0p\0p\0-\0p\0u\0b\0-\0((?:[0-9]\0){16})[~/]\0(?:[0-9]\0)+", bundle)
    pubs.update(m.decode("utf-16-le").encode("ascii") for m in utf16)
    require(pubs == {publisher.encode("ascii")}, "Non-demo publisher")
    code = core["ToqueCertoQA"]
    require(len(code) > 20 and code[:4] == b"\xca\xfe\xba\xbe", "Unexpected native executable format")


def main(argv):
    require(len(argv) == 5 and argv[1] in ("tar", "app"), "Usage: verify-exact-ios-demo.py tar|app PATH ORIGINAL_ARCHIVE_SHA256 SIGNED_TREE_SHA256")
    archive_sha, tree_sha = argv[3:]
    require(all(re.fullmatch(r"[0-9a-f]{64}", h) for h in (archive_sha, tree_sha)), "Exact expected sha256 fingerprints required")
    p = pathlib.Path(argv[2])
    if argv[1] == "tar":
        verify(*from_tar(p, archive_sha), tree_sha)
        print("IOS_LOCKED_ORIGINAL_ARCHIVE_AND_SIGNED_FILE_TREE_VERIFIED")
    else:
        require(sys.platform == "darwin", "An extracted .app also requires Apple's codesign on macOS")
        verify(*from_directory(p), tree_sha)
        subprocess.run(["/usr/bin/codesign", "--verify", "--deep", "--strict", str(p.resolve())], check=True)
        print("IOS_LOCKED_EQUIVALENT_SIGNED_APP_AND_CODESIGN_VERIFIED")


if __name__ == "__main__":
    try:
        main(sys.argv)
    except (ValueError, OSError, subprocess.CalledProcessError) as exc:
        sys.exit("STOP: " + str(exc))
