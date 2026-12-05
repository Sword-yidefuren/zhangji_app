# 从主仓库（小程序）同步共享代码，并重新打上 App 侧补丁
# 用法： .\tools\sync-shared.ps1 -Source "C:\Users\Sword\Desktop\电表小程序2.0"
param([string]$Source = 'C:\Users\Sword\Desktop\电表小程序2.0')

$ErrorActionPreference = 'Stop'
$dst = Split-Path $PSScriptRoot -Parent

Copy-Item "$Source\common\*"       (Join-Path $dst 'common')       -Recurse -Force
Copy-Item "$Source\api\*"          (Join-Path $dst 'api')          -Recurse -Force
Copy-Item "$Source\noise_common\*" (Join-Path $dst 'noise_common') -Recurse -Force
Copy-Item "$Source\pages\handheld\*.vue" (Join-Path $dst 'pages\handheld') -Force
Copy-Item "$Source\components\nav-back" (Join-Path $dst 'components\nav-back') -Recurse -Force
foreach ($f in @('ble-connect-panel.vue','ble-drawer.vue','ble-settings.vue','ble-status-chip.vue','bluetooth-window.vue','packet-log.vue')) {
    Copy-Item "$Source\components\$f" (Join-Path $dst 'components') -Force
}
Copy-Item "$Source\static\*" (Join-Path $dst 'static') -Recurse -Force
Copy-Item "$Source\uni_modules\uni-icons" (Join-Path $dst 'uni_modules\uni-icons') -Recurse -Force

# 补丁：页面里的鉴权混入改成 App 版引擎混入
$n = 0
foreach ($f in (Get-ChildItem (Join-Path $dst 'pages\handheld') -Filter *.vue)) {
    $t = [IO.File]::ReadAllText($f.FullName)
    if ($t.Contains('@/common/auth-check.js')) {
        $t = $t.Replace('@/common/auth-check.js', '@/common/app-mixin.js')
        [IO.File]::WriteAllText($f.FullName, $t, (New-Object System.Text.UTF8Encoding($false)))
        $n++
    }
}
Remove-Item (Join-Path $dst 'common\auth-check.js') -Force -ErrorAction SilentlyContinue

Write-Output ("同步完成，改写页面 $n 个。请 git diff 检查后提交。")