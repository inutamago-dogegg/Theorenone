param([switch]$Fixtures,[switch]$Plugins)
$ErrorActionPreference = "Stop"
Push-Location (Join-Path $PSScriptRoot "..")
try {
    if (($env:THEORENONE_PORT -and $env:THEORENONE_PORT -ne "17946") -or $env:THEORENONE_TEST_DIR) { throw "Unsafe test environment" }
    New-Item -ItemType Directory -Force -Path "$env:TEMP/theotest" | Out-Null
    if (-not $env:NODE_PATH) { $env:NODE_PATH="$env:TEMP/theotest/node_modules" }
    cargo build --release --locked
    if ($LASTEXITCODE) { throw "Build failed" }
    cargo test --release --locked
    if ($LASTEXITCODE) { throw "Rust tests failed" }
    cargo clippy --release --locked -- -D warnings
    if ($LASTEXITCODE) { throw "Clippy failed" }
    $cases = @("model","codex-model","workflow","save-server","workflow-ui","ui-flow-2","inspector","editor","chord-edit","source-tools","control","freeze","routing","automation","modulation","inserts","ports","insert-ui","palette","sound-index","preview","metronome","bundle-state","monitor","regions","functions","recovery","media-recovery","commands","discovery","devices","exchange","preferences","overrides","rates","review","variants","selection","performance","definitions","time","approval","codex-assist","keep-tracks","clip-order","compare-play","voice-audition","layout","dock-modes","board","popout","themes","contrast","other-parts","play-in","choose-play","type-play","row-zoom","repeat-model","repeat-changes","repeat-bars","drum-grid","step-notes","play-and-extend","export-tail","song-volume","volume-line","live-effects","finish-song","show-notes","follow-notes","bar-names","clip-shape","recent-songs","see-song","song-changes","earlier-takes","restore-bars","sound-catalog","sound-preview","sound-panel","choose-sound","fast-song","clip-edit","range-model","range-edit","text-select","globals","words","feel-model","feel-panel","feel-play","chord-model","chord-panel","note-tools","song-tools","effect-lines","finish-tools","takes-store","arrange-model","arrange-song","slow-reference","reference-beats","beat-tempo","alternate","keep-played","by-ear","perf")
    if ($Plugins) { & ./tests/vst-bus.ps1; $cases += @("studio","integrity","separation") }
    if ($Fixtures) {
        $cases += @("fixtures","midi-controls","midi-reference","parts","sampler-play","timbre","reference-formats","soundfont","comparison","meters","musicxml","production")
        if ($Plugins) { $cases += @("instruments","latency") }
    }
    node tests/run.cjs @cases
    if ($LASTEXITCODE) { throw "Tests failed" }
} finally {
    Pop-Location
}
