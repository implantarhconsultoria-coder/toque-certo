#!/usr/bin/env python3
"""Public-safe Xcode triage: never output raw content, coordinates, IDs or paths."""
import pathlib
import re
import sys

PHASES = {"generate-target", "resolve-sim", "boot-sim", "toolchain", "build-for-testing",
          "artifact-check", "test-without-building", "test-summary"}

RULES = (
    ("sandbox_denial", r"operation not permitted|sandbox:.*deny|deny\(1\)"),
    ("simulator_destination", r"unable to find a device matching|ineligible destinations|unsupported destination|simruntime\.ios.*not (installed|available)|simulator runtime is not available|unable to boot"),
    ("test_scheme", r"scheme .* not (currently )?configured for the test action|scheme .* not found|scheme .* does not contain|test plan .*not found|does not contain a scheme"),
    ("test_source_path", r"build input file cannot be found|could not open input file|no such file or directory.*\.swift|error opening input file"),
    ("xctest_link", r"no such module ['“]?xc(uitest|uiautomation|test)|framework ['“]?xc(test|uiautomation).*not found|framework not found xc(test|uiautomation)|unable to find framework.*xc(?:test|uiautomation)|undefined symbols.*xc(test|uiautomation)"),
    ("swift_type_mismatch", r"\.swift:(\d+:){1,2}\s*error:.*(?:cannot convert|ambiguous use|has no member|is unavailable|missing argument label|extra argument)"),
    ("swift_compile", r"\.swift:(\d+:){1,2}\s*(fatal )?error:|command swiftcompile failed|swiftemitmodule.*failed"),
    ("simulator_signing", r"code ?sign(?:ing)?.*(failed|required|error)|requires a development team|no signing certificate|no profiles for|provisioning profile .* (required|not found)|code object is not signed"),
    ("native_framework_or_link", r"framework not found|library not found|undefined symbols|linker command failed|linking in object file built for|building for ios simulator, but"),
    ("build_dependency", r"unable to load contents of file list|unable to open base configuration reference|could not build module|unable to find module dependency|cocoapods could not find compatible versions|module map file .* not found"),
    ("simulator_install_or_launch", r"failed to (install|launch)|unable to install|test runner.*(crashed|failed to launch)"),
    ("xcode_build_script", r"command phasescriptexecution failed|emit-module command failed|command .* failed with a nonzero exit code"),
    ("ad_check_inconclusive", r"inconclusivo:|no demonstrable demo callback"),
)

def categorize(content):
    lowered = content.lower()
    return [name for name, rule in RULES if re.search(rule, lowered, re.MULTILINE)]

def main():
    phase = sys.argv[1] if len(sys.argv)>1 and sys.argv[1] in PHASES else "unknown"
    try:
        content = pathlib.Path(sys.argv[2]).read_text(encoding="utf-8",errors="replace")
    except (OSError, IndexError):
        content = ""
    kinds = categorize(content) or ["unclassified"]
    # These are predefined fixed tokens only; never emit matching lines, captured groups or filenames.
    print("TOQUE_XCODE phase="+phase+" result=not_verified category="+",".join(kinds))

if __name__ == "__main__":
    main()
