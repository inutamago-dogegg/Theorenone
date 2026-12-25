# 保存・開く画面を待ち、最初に入っている名前を出してから、指定した答えを返す。
param([ValidateSet("ok","cancel")][string]$Answer, [string]$Path = "", [int]$Seconds = 20)
$ErrorActionPreference = "Stop"
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Dialog {
  delegate bool Each(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, Each f, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, StringBuilder l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, string l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  static string Class(IntPtr h) { var s = new StringBuilder(64); GetClassName(h, s, 64); return s.ToString(); }
  public static IntPtr Find(uint owner) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, p) => { uint pid; GetWindowThreadProcessId(h, out pid);
      if (pid == owner && IsWindowVisible(h) && Class(h) == "#32770" && Edit(h) != IntPtr.Zero) { found = h; return false; } return true; }, IntPtr.Zero);
    return found;
  }
  public static IntPtr Edit(IntPtr dialog) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(dialog, (h, p) => { int id = GetDlgCtrlID(h);
      if (Class(h) == "Edit" && IsWindowVisible(h) && (id == 1001 || id == 1148)) { found = h; return false; } return true; }, IntPtr.Zero);
    return found;
  }
  public static string Text(IntPtr h) { var s = new StringBuilder(32768); SendMessage(h, 0x000D, (IntPtr)s.Capacity, s); return s.ToString(); }
  // 選んで置き換えると、打ち込んだときと同じ変更の知らせが画面へ届く。
  public static void Set(IntPtr h, string s) { SendMessage(h, 0x00B1, IntPtr.Zero, new IntPtr(-1)); SendMessage(h, 0x00C2, (IntPtr)1, s); }
}
"@
$app = (Get-Process theorenone).Id
$end = (Get-Date).AddSeconds($Seconds)
do {
    $window = [Dialog]::Find($app)
    if ($window -ne [IntPtr]::Zero) { break }
    Start-Sleep -Milliseconds 200
} while ((Get-Date) -lt $end)
if ($window -eq [IntPtr]::Zero) { Write-Output "none"; exit 0 }
Start-Sleep -Milliseconds 800
$edit = [Dialog]::Edit($window)
Write-Output ("name=" + [Dialog]::Text($edit))
if ($Path) { [Dialog]::Set($edit, $Path) }
$command = if ($Answer -eq "ok") { 1 } else { 2 }
Start-Sleep -Milliseconds 300
Write-Output ("sent=" + [Dialog]::Text($edit))
[void][Dialog]::PostMessage($window, 0x0111, [IntPtr]$command, [IntPtr]::Zero)
