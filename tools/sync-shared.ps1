# 从主仓库（小程序）同步共享代码，并重新打上 App 侧补丁
# 用法： .\tools\sync-shared.ps1 -Source "C:\Users\Sword\Desktop\电表小程序2.0"
param([string]$Source = 'C:\Users\Sword\Desktop\电表小程序2.0')

$ErrorActionPreference = 'Stop'
$dst = Split-Path $PSScriptRoot -Parent

# App 专属 BLE 写入节流与 645/FF 回包处理不能被小程序同名文件覆盖。
# 这些文件如需吸收小程序的新改动，须逐文件对比后手工合并。
Get-ChildItem (Join-Path $Source 'common') -Force |
    Where-Object { $_.Name -notin @('app-mixin.js', 'app-645-bundle.js', 'android-documents.js', 'node-import.js', 'log-export.js', 'runtime-log.js') } |
    Copy-Item -Destination (Join-Path $dst 'common') -Recurse -Force
Get-ChildItem (Join-Path $Source 'api') -Force | Where-Object { $_.Name -ne 'bluetooth-manager.js' } |
    Copy-Item -Destination (Join-Path $dst 'api') -Recurse -Force
Copy-Item "$Source\noise_common\*" (Join-Path $dst 'noise_common') -Recurse -Force
Get-ChildItem (Join-Path $Source 'pages\handheld') -Filter '*.vue' -File |
    Where-Object { $_.Name -notin @('meter-reading.vue','mobile-concentrator.vue','route-freeze.vue','noise-evaluate.vue','carrier-detect.vue','meter-search.vue','business-frame.vue','handheld.vue') } |
    Copy-Item -Destination (Join-Path $dst 'pages\handheld') -Force
Copy-Item "$Source\components\nav-back" (Join-Path $dst 'components\nav-back') -Recurse -Force
foreach ($f in @('ble-settings.vue','ble-status-chip.vue')) {
    Copy-Item "$Source\components\$f" (Join-Path $dst 'components') -Force
}
# logo.png 是 App 专属图标（1024 独立 App 图标），不能被小程序 200×200 的旧图覆盖
Get-ChildItem (Join-Path $Source 'static') -Force | Where-Object { $_.Name -ne 'logo.png' } |
    Copy-Item -Destination (Join-Path $dst 'static') -Recurse -Force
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
