# ============================================================
#  合并项目一键启动（LingQ + 沉浸语 Immerso）
#    1. 首次运行自动安装两个应用的依赖（npm run setup）
#    2. 同时拉起：LingQ 后端 3001 / LingQ 前端 5173 / Immerso 3210
#  跳过安装直接启动：.\start.ps1 -SkipSetup
# ============================================================
Set-Location $PSScriptRoot

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  Write-Host "[错误] 未找到 npm，请先安装 Node.js 22+ 。" -ForegroundColor Red
  Read-Host "按回车退出"
  exit 1
}

if (-not $SkipSetup) {
  if (-not (Test-Path "apps/lingq/node_modules")) {
    Write-Host "[1/2] 安装两个应用的依赖..." -ForegroundColor Cyan
    npm run setup
    if ($LASTEXITCODE -ne 0) {
      Write-Host "[错误] 依赖安装失败，请查看上面的输出。" -ForegroundColor Red
      Read-Host "按回车退出"
      exit 1
    }
  } else {
    Write-Host "依赖已安装（如需重装请手动运行 npm run setup）。"
  }
}

Write-Host ""
Write-Host "启动三个服务：LingQ API http://127.0.0.1:3001 | LingQ Web http://127.0.0.1:5173 | Immerso http://127.0.0.1:3210" -ForegroundColor Cyan
Write-Host "按 Ctrl+C 停止全部服务。" -ForegroundColor DarkGray
Write-Host ""
npm run dev
