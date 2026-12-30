#!/usr/bin/env bash
# Mac・Linuxの配布版をtarget/に作る。Windowsはpackage.ps1。先にcargo build --release --lockedを済ませる。
set -euo pipefail
cd "$(dirname "$0")/.."
sounds=(target/sounds/FluidR3_GM.sf2 target/sounds/FluidR3_GM-LICENSE.txt)
for file in "${sounds[@]}"; do
    [[ -s "$file" ]] || { echo "Run node tools/fetch-sounds.mjs first" >&2; exit 1; }
done
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
target=$(rustc -vV | sed -n 's/^host: //p')
stage=$(mktemp -d "$PWD/target/package-XXXXXX")
trap 'rm -rf "$stage"' EXIT

licenses() {
    mkdir -p "$1"
    mkdir -p "$1/../sounds"
    cp "${sounds[@]}" "$1/../sounds/"
    cp "${sounds[1]}" "$1/"
    cp src/vendor/fflate.LICENSE "$1/"
    cp crates/theocore/src/references/words.LICENSE.md "$1/"
    cargo metadata --format-version 1 --locked --filter-platform "$target" | python3 -c '
import json, pathlib, shutil, sys
out = pathlib.Path(sys.argv[1])
index = []
for p in json.load(sys.stdin)["packages"]:
    if not p["source"]:
        continue
    index.append(" ".join(str(p[k]) for k in ("name", "version", "license", "repository")))
    for f in pathlib.Path(p["manifest_path"]).parent.iterdir():
        if f.is_file() and f.name.upper().startswith(("LICENSE", "LICENCE", "COPYING", "NOTICE")):
            shutil.copyfile(f, out / "-".join((p["name"], p["version"], f.name)))
(out / "dependencies.txt").write_text("\n".join(index) + "\n", encoding="utf-8")
' "$1"
}

case "$(uname -s)" in
Darwin)
    app="$stage/disk/Theorenone.app/Contents"
    mkdir -p "$app/MacOS" "$app/Resources"
    cp target/release/theorenone "$app/MacOS/"
    licenses "$app/Resources/licenses"
    cp LICENSE "$app/Resources/"
    cat >"$app/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Theorenone</string>
<key>CFBundleIdentifier</key><string>jp.theorenone.desktop</string>
<key>CFBundleExecutable</key><string>theorenone</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleVersion</key><string>$version</string>
<key>CFBundleDevelopmentRegion</key><string>ja</string>
<key>LSMinimumSystemVersion</key><string>11.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
    # 証明書のない仮の署名。Appleシリコンでは署名がないと起動できない。
    codesign --force --sign - "$stage/disk/Theorenone.app"
    codesign --verify --strict "$stage/disk/Theorenone.app"
    ln -s /Applications "$stage/disk/Applications"
    hdiutil create -quiet -ov -volname Theorenone -srcfolder "$stage/disk" -format UDZO \
        "target/Theorenone-$version-mac-$(uname -m).dmg"
    ;;
Linux)
    name="Theorenone-$version-linux-$(uname -m)"
    mkdir "$stage/$name"
    cp target/release/theorenone README.md LICENSE CHANGELOG.md "$stage/$name/"
    mkdir "$stage/$name/docs"
    cp docs/Manual.md "$stage/$name/docs/"
    licenses "$stage/$name/licenses"
    tar -C "$stage" -czf "target/$name.tar.gz" "$name"
    ;;
*)
    echo "WindowsではPowerShellでtools/package.ps1を使います" >&2
    exit 1
    ;;
esac
ls -l target/Theorenone-"$version"-*
