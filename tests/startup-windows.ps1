if ($env:GITHUB_ACTIONS -cne "true" -or $env:OS -ne "Windows_NT") { return }
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Workspace {
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int cmd);
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
"@
$dir = New-Item -ItemType Directory -Path (Join-Path $env:RUNNER_TEMP ([guid]::NewGuid()))
$env:LOCALAPPDATA = $dir.FullName
$exe = (Resolve-Path target/release/theorenone.exe).Path
$owned = [Collections.Generic.List[Diagnostics.Process]]::new()
function Start-Workspace([switch]$Headless) {
    $info = [Diagnostics.ProcessStartInfo]::new($exe)
    $info.UseShellExecute = $false
    if ($Headless) { $info.Arguments = "--headless" }
    $p = [Diagnostics.Process]::Start($info)
    $owned.Add($p)
    return $p
}
# 渡した処理からは、ここの変数も見える。呼ぶ側の変数を隠さない名前にする。
function Wait-Until($waitCheck, $waitName) {
    for ($i=0; $i -lt 150; $i++) {
        if (& $waitCheck) { return }
        Start-Sleep -Milliseconds 200
    }
    throw "Timeout $waitName"
}
function Test-Server($number,$p) {
    try {
        $r = Invoke-WebRequest "http://127.0.0.1:$number/health" -TimeoutSec 1 -UseBasicParsing
        return ($r.Headers["X-Theorenone-Pid"] -eq "$($p.Id)" -and $r.Content -eq "Theorenone")
    } catch { return $false }
}
function Press-Choice($expected,$label) {
    $root = [Windows.Automation.AutomationElement]::RootElement
    $scope = [Windows.Automation.TreeScope]::Descendants
    $any = [Windows.Automation.Condition]::TrueCondition
    try { Wait-Until {
        foreach ($w in $root.FindAll([Windows.Automation.TreeScope]::Children,$any)) {
            if ($w.Current.Name -ne "Theorenone") { continue }
            $items = $w.FindAll($scope,$any)
            if (!(($items | ForEach-Object { $_.Current.Name }) -match $expected)) { continue }
            foreach ($item in $items) {
                if ($item.Current.Name -eq $label) {
                    $item.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
                    return $true
                }
            }
        }
    } $expected } catch {
        foreach ($w in $root.FindAll([Windows.Automation.TreeScope]::Children,$any)) {
            Write-Host "Window: $($w.Current.Name) / $(($w.FindAll($scope,$any) | ForEach-Object { $_.Current.Name }) -join ' | ')"
        }
        throw
    }
}
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,17846)
try {
    $listener.Start()
    $blocked = Start-Workspace
    $expected = "『$((Get-Process -Id $PID).ProcessName)』"
    Press-Choice $expected "もう一度試す"
    Press-Choice $expected "閉じる"
    Wait-Until { $blocked.HasExited } "close"
    $listener.Stop()
    $env:THEORENONE_PORT = "17846"
    $old = Start-Workspace -Headless
    Wait-Until { Test-Server 17846 $old } "old"
    $env:THEORENONE_PORT = "17946"
    $env:LOCALAPPDATA = Join-Path $dir.FullName "tests"
    $test = Start-Workspace -Headless
    $env:LOCALAPPDATA = $dir.FullName
    Wait-Until { Test-Server 17946 $test } "test"
    $first = Start-Workspace
    Press-Choice "前のTheorenoneがまだ終了していません" "前のTheorenoneを終了して開く"
    Wait-Until { $old.HasExited -and (Test-Server 17846 $first) } "recovery"
    Wait-Until { $first.Refresh(); $first.MainWindowHandle -ne 0 } "window"
    $handle = $first.MainWindowHandle
    [void][Workspace]::ShowWindow($handle,6)
    Wait-Until { [Workspace]::IsIconic($handle) } "minimize"
    $second = Start-Workspace
    Wait-Until { $second.HasExited -and ![Workspace]::IsIconic($handle) -and [Workspace]::GetForegroundWindow() -eq $handle } "activate"
    if (!(Test-Server 17946 $test)) { throw "Lost test server" }
    $first.Kill()
    $first.WaitForExit()
    $a = Start-Workspace
    $b = Start-Workspace
    Wait-Until { ($a.HasExited -and (Test-Server 17846 $b)) -or ($b.HasExited -and (Test-Server 17846 $a)) } "simultaneous launches"
} finally {
    $listener.Stop()
    foreach ($p in $owned) {
        if (!$p.HasExited) { $p.Kill(); $p.WaitForExit() }
    }
    Remove-Item -LiteralPath $dir.FullName -Force -Recurse -ErrorAction SilentlyContinue
}
