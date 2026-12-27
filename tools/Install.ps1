param([string]$Destination = (Join-Path $env:LOCALAPPDATA 'Programs/Theorenone'), [switch]$NoShortcut)
$ErrorActionPreference = 'Stop'
$exe = Join-Path $PSScriptRoot 'theorenone.exe'
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw '展開した配布フォルダでInstall.ps1を実行してください' }
$dir = New-Item -ItemType Directory -Force -Path $Destination
$target = Join-Path $dir.FullName 'theorenone.exe'
if ((Get-Process -Name theorenone -ErrorAction SilentlyContinue | Where-Object Path -eq $target)) { throw 'インストール済みのTheorenoneを閉じて、もう一度実行してください' }
foreach ($item in 'theorenone.exe','revision.txt','README.md','LICENSE','CHANGELOG.md','docs','requirements.txt','Setup-VST.ps1','licenses','sounds','API.md','package.json','package-lock.json','tools','tests','Theorenone-Implementation-Kit') {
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
