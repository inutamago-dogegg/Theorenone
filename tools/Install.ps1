param([string]$Destination = (Join-Path $env:LOCALAPPDATA 'Programs/Theorenone'), [switch]$NoShortcut)
$ErrorActionPreference = 'Stop'
$exe = Join-Path $PSScriptRoot 'theorenone.exe'
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Run Install.ps1 from the extracted release folder.' }
$dir = New-Item -ItemType Directory -Force -Path $Destination
$target = Join-Path $dir.FullName 'theorenone.exe'
if ((Get-Process -Name theorenone -ErrorAction SilentlyContinue | Where-Object Path -eq $target)) { throw 'Close the installed app and try again.' }
foreach ($item in 'theorenone.exe','revision.txt','README.md','requirements.txt','Setup-VST.ps1','licenses','API.md','package.json','package-lock.json','tools','tests','Theorenone-Implementation-Kit') {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $item) -Destination $dir.FullName -Recurse -Force
}
if (-not $NoShortcut) {
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Programs')) 'Theorenone.lnk'))
    $link.TargetPath = $target
    $link.WorkingDirectory = $dir.FullName
    $link.Save()
}
Write-Output $target
