$ErrorActionPreference="Stop"
$graph=cargo metadata --format-version 1 --locked --offline --filter-platform x86_64-pc-windows-msvc | ConvertFrom-Json
$pkg=$graph.packages | Where-Object name -eq vst3
$example=Join-Path (Split-Path $pkg.manifest_path) "examples/gain.rs"
# Adapt the locally installed binding's gain example into a two-bus loopback.
$code=(Get-Content $example -Raw).Replace("kInput => 1,","kInput => 2,").Replace("kOutput => 1,","kOutput => 2,").Replace("numInputs != 1","numInputs != 2").Replace("numOutputs != 1","numOutputs != 2").Replace("input_buses[0]","input_buses[1]").Replace("output_buses[0]","output_buses[1]")
$code=$code -replace '(BusDirections_::k(?:Input|Output) => match index \{\s+)0 =>', '$1 0 | 1 =>'
$testDir=Join-Path $PWD "target/bus-test"
New-Item -ItemType Directory -Force $testDir | Out-Null
Set-Content "$testDir/loopback.rs" $code -Encoding utf8
$lib=Get-ChildItem target/release/deps/libvst3-*.rlib | Sort-Object LastWriteTime -Descending | Select-Object -First 1
rustc --edition 2021 --crate-type cdylib -L dependency=target/release/deps --extern "vst3=$($lib.FullName)" "$testDir/loopback.rs" -o "$testDir/loopback.vst3"
if($LASTEXITCODE){throw "loopback compile failed"}
& .venv/Scripts/python.exe tests/vst_bus.py
if($LASTEXITCODE){throw "bus test failed"}
