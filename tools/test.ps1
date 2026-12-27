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
    $cases = Get-Content tests/suites.json -Raw | ConvertFrom-Json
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
