param([switch]$Fixtures,[switch]$Plugins)
$ErrorActionPreference = "Stop"
Push-Location (Join-Path $PSScriptRoot "..")
try {
    New-Item -ItemType Directory -Force -Path "$env:TEMP/theotest" | Out-Null
    if (-not $env:NODE_PATH) { $env:NODE_PATH="$env:TEMP/theotest/node_modules" }
    cargo test --release --locked
    if ($LASTEXITCODE) { throw "Rust tests failed" }
    cargo clippy --release --locked -- -D warnings
    if ($LASTEXITCODE) { throw "Clippy failed" }
    $cases = @("model","codex-model","workflow","save-server","workflow-ui","ui-flow-2","inspector","editor","chord-edit","source-tools","control","freeze","routing","automation","modulation","inserts","ports","insert-ui","palette","sound-index","preview","metronome","bundle-state","monitor","regions","functions","recovery","media-recovery","commands","discovery","devices","exchange","preferences","overrides","rates","review","variants","selection","performance","definitions","time","approval","codex-assist","layout","dock-modes","board","popout","themes","contrast","perf")
    if ($Plugins) { & ./tests/vst-bus.ps1; $cases += @("studio","integrity","separation") }
    if ($Fixtures) {
        $cases += @("fixtures","midi-controls","midi-reference","parts","sampler-play","timbre","reference-formats","soundfont","comparison","meters","musicxml","production")
        if ($Plugins) { $cases += @("instruments","latency") }
    }
    foreach ($case in $cases) {
        Write-Host "Running $case"
        if ($case -eq "save-server") { node tests/save-server.cjs --shared }
        else { node "tests/$case.cjs" }
        if ($LASTEXITCODE) { throw "$case failed" }
    }
    Write-Host "Passed $($cases.Count) suites"
} finally {
    Pop-Location
}
