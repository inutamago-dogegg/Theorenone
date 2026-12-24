$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    if (-not (Test-Path -LiteralPath 'requirements.txt')) { throw 'Run Setup-VST.ps1 from the extracted release folder.' }
    py -3.12 -m venv .venv
    if ($LASTEXITCODE) { throw 'Python 3.12 is required.' }
    & .venv/Scripts/python.exe -m pip install -r requirements.txt
    if ($LASTEXITCODE) { throw 'Could not install VST worker dependencies.' }
} finally { Pop-Location }
