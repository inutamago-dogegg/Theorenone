[CmdletBinding()]
param(
    [ValidateSet('Inspect','Preview','Validate','Compare','Disconnect')]
    [string]$Action='Inspect',
    [switch]$Connect,
    [switch]$Source,
    [string]$Proposal,
    [ValidateSet('A','B')][string]$Side,
    [string]$Base
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Net.Http
$key=$env:THEORENONE_SESSION
if (!$key -or $Action -eq 'Disconnect') {
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    $ae=[System.Windows.Automation.AutomationElement]
    $tree=[System.Windows.Automation.TreeScope]::Descendants
    $apps=@(Get-Process theorenone -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0)
    if ($apps.Count -ne 1) {throw 'Theorenone のメイン画面を1つ開いてください'}
    $app=$ae::FromHandle($apps[0].MainWindowHandle)
    function Find-TheoControl($id) {
        $app.FindFirst($tree,[System.Windows.Automation.PropertyCondition]::new($ae::AutomationIdProperty,$id))
    }
    function Wait-TheoControl($id) {
        for($i=0;$i -lt 30;$i++){
            $element=Find-TheoControl $id
            if($element){return $element}
            Start-Sleep -Milliseconds 100
        }
        throw "Theorenone の $id を確認できません"
    }
    if (!(Find-TheoControl external)) {
        if (!$Connect) {throw 'AI編集を開くか -Connect を指定してください'}
        $button=Wait-TheoControl control
        $button.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle()
    }
    $box=Wait-TheoControl external
    if (!(Find-TheoControl bridge)) {
        $box.FindFirst($tree,[System.Windows.Automation.Condition]::TrueCondition).GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand()
    }
    $bridge=Wait-TheoControl bridge
    if ($Action -eq 'Disconnect') {
        if ($bridge.Current.Name -eq '切断') {$bridge.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()}
        return
    }
    if ($bridge.Current.Name -eq 'CLI / MCP を接続' -and $Connect) {
        $bridge.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        Start-Sleep -Milliseconds 400
    }
    $box=Wait-TheoControl external
    if ((Wait-TheoControl bridge).Current.Name -ne '切断'){throw '外部接続がオフです'}
    $key=$null
    foreach ($item in $box.FindAll($tree,[System.Windows.Automation.Condition]::TrueCondition)){
        if ($item.Current.Name -match '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$') {$key=$item.Current.Name;break}
    }
}
if (!$key){throw '外部接続を確認してください'}
$handler=[System.Net.Http.HttpClientHandler]::new()
$handler.UseProxy=$false
$handler.AllowAutoRedirect=$false
$client=[System.Net.Http.HttpClient]::new($handler)
$client.Timeout=[TimeSpan]::FromSeconds(12)
$client.DefaultRequestHeaders.Add('X-Theorenone','1')
function Send-TheoRequest($data){
    $json=ConvertTo-Json -InputObject @{token=$key;data=$data} -Depth 60 -Compress
    $content=[System.Net.Http.StringContent]::new($json,[Text.Encoding]::UTF8,'application/json')
    $reply=$client.PostAsync('http://127.0.0.1:17846/control/run',$content).GetAwaiter().GetResult()
    if(!$reply.IsSuccessStatusCode){throw "Theorenone HTTP $([int]$reply.StatusCode)"}
    $result=ConvertFrom-Json -InputObject ($reply.Content.ReadAsStringAsync().GetAwaiter().GetResult())
    if($result.error){throw $result.error}
    return $result
}
try {
    $state=Send-TheoRequest @{method='inspect'}
    if($Action -eq 'Inspect'){
        if(!$Source){$state.PSObject.Properties.Remove('source')}
        $result=$state
    } elseif ($Action -eq 'Compare'){
        if(!$Side -or !$state.comparing -or $Base -cne $state.revision){throw '比較中の版と A/B を確認してください'}
        $result=Send-TheoRequest @{method='compare';base=$Base;side=$Side}
    } else {
        $plan=Get-Content -LiteralPath $Proposal -Raw -Encoding UTF8 | ConvertFrom-Json
        if($state.comparing -or $plan.base -cne $state.revision){throw '比較中または版が変わりました。再取得してください'}
        $request=@{method='validate';base=$plan.base;changes=$plan.changes;preview=$true}
        if($plan.alternatives){$request.alternatives=$plan.alternatives}
        if($plan.name){$request.name=$plan.name}
        $result=Send-TheoRequest $request
        if($Action -eq 'Preview' -and $result.valid){
            $request.method='propose'
            $result=Send-TheoRequest $request
        }
    }
    ConvertTo-Json -InputObject $result -Depth 60
} finally {$client.Dispose();$key=$null}
