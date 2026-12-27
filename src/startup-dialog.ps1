$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$f=New-Object Windows.Forms.Form
$f.Text='Theorenone'
$f.StartPosition='CenterScreen'
$f.ClientSize='520,160'
$f.FormBorderStyle='FixedDialog'
$f.MaximizeBox=$false
$f.MinimizeBox=$false
$f.Font=New-Object Drawing.Font('Yu Gothic UI',10)
$l=New-Object Windows.Forms.Label
$l.SetBounds(18,15,485,80)
$l.Text=$env:THEO_MESSAGE
$f.Controls.Add($l)
function button($label,$left,$result){
 $b=New-Object Windows.Forms.Button
 $b.SetBounds($left,108,$(if($result -eq 'Yes'){210}else{90}),34)
 $b.Text=$label
 $b.DialogResult=$result
 $f.Controls.Add($b)
 return $b
}
$d=button '詳しく' 10 'None'
$d.Add_Click({[void][Windows.Forms.MessageBox]::Show($f,$env:THEO_DETAILS,'詳しく')})
if($env:THEO_FINISH -eq 'true'){[void](button '前のTheorenoneを終了して開く' 106 'Yes')}
$f.AcceptButton=button 'もう一度試す' 322 'Retry'
$f.CancelButton=button '閉じる' 418 'Cancel'
$f.ShowDialog().ToString()
