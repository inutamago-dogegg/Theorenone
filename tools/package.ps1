param([switch]$SkipBuild)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$stageRoot = $null
Push-Location $root
try {
    $sounds = 'target/sounds/FluidR3_GM.sf2','target/sounds/FluidR3_GM-LICENSE.txt'
    foreach ($sound in $sounds) {
        if (!(Test-Path -LiteralPath $sound -PathType Leaf) -or !(Get-Item -LiteralPath $sound).Length) {
            throw 'Run node tools/fetch-sounds.mjs first'
        }
    }
    if (-not $SkipBuild) {
        cargo build --locked --release
        if ($LASTEXITCODE) { throw 'Release build failed' }
    }
    $rev = git rev-parse --short HEAD
    if ($LASTEXITCODE -or $rev -notmatch '^[0-9a-f]+$') { throw 'Cannot identify revision' }
    $stageRoot = Join-Path $root ("target/package-" + [guid]::NewGuid().ToString("N"))
    $folder = Join-Path $stageRoot 'Theorenone-win-x64'
    New-Item -ItemType Directory -Force -Path $folder | Out-Null
    foreach ($item in 'target/release/theorenone.exe','README.md','LICENSE','CHANGELOG.md','requirements.txt','tools/Install.ps1','tools/Setup-VST.ps1') {
        Copy-Item -LiteralPath $item -Destination $folder -Force
    }
    foreach ($file in 'tools/control.mjs','tools/theorenone.py','API.md','docs/Manual.md','package.json','package-lock.json','tests/VALIDATION.md','tests/ACCEPTANCE.md','Theorenone-Implementation-Kit/README.md','Theorenone-Implementation-Kit/MyDAW-Spec.md','Theorenone-Implementation-Kit/Language-Spec.md','Theorenone-Implementation-Kit/UI-Spec.md') {
        $target = Join-Path $folder $file
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
        Copy-Item -LiteralPath $file -Destination $target -Force
    }
    $licenses = Join-Path $folder 'licenses'
    New-Item -ItemType Directory -Path $licenses -Force | Out-Null
    $soundDir = New-Item -ItemType Directory -Path (Join-Path $folder 'sounds')
    Copy-Item -LiteralPath $sounds -Destination $soundDir.FullName
    Copy-Item -LiteralPath $sounds[1] -Destination $licenses
    Copy-Item -LiteralPath 'src/vendor/fflate.LICENSE' -Destination $licenses -Force
    Copy-Item -LiteralPath 'crates/theocore/src/references/words.LICENSE.md' -Destination $licenses -Force
    $graph = cargo metadata --format-version 1 --locked --offline --filter-platform x86_64-pc-windows-msvc | ConvertFrom-Json
    if ($LASTEXITCODE) { throw 'Could not enumerate dependencies' }
    $graph.packages | Where-Object source | ForEach-Object {
        $package = $_
        "$($package.name) $($package.version) $($package.license) $($package.repository)"
        Get-ChildItem -LiteralPath (Split-Path -Parent $package.manifest_path) -File | Where-Object Name -Match '^(LICENSE|COPYING|NOTICE)' | ForEach-Object {
            Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $licenses "$($package.name)-$($package.version)-$($_.Name)") -Force
        }
    } | Set-Content -LiteralPath (Join-Path $licenses 'dependencies.txt') -Encoding utf8
    Set-Content -LiteralPath (Join-Path $folder "revision.txt") -Value $rev
    $archive = Join-Path $root "target/Theorenone-win-x64.zip"
    Compress-Archive -LiteralPath $folder -DestinationPath $archive -Force
    Get-FileHash -Algorithm SHA256 -LiteralPath $archive | Format-List
} finally {
    if ($stageRoot -and (Test-Path -LiteralPath $stageRoot)) {
        $resolved = (Resolve-Path -LiteralPath $stageRoot).Path
        if ((Split-Path -Parent $resolved) -eq (Join-Path $root 'target') -and (Split-Path -Leaf $resolved) -match '^package-[a-f0-9]{32}$') {
            Remove-Item -LiteralPath $resolved -Recurse -Force
        }
    }
    Pop-Location
}
