# ============================================================
#  langRock 一键启动（统一入口）
#    1. 首次运行自动安装依赖（npm run setup）
#    2. 拉起统一网关 shell → http://127.0.0.1:4310
#       （reader 阅读沉浸 /reader，course 互动课程 /course）
#  跳过安装直接启动：.\start.ps1 -SkipSetup
# ============================================================
param([switch]$SkipSetup)

Set-Location $PSScriptRoot

if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
  Write-Host "[错误] 未找到 npm，请先安装 Node.js 22+ 。" -ForegroundColor Red
  Read-Host "按回车退出"
  exit 1
}

if (-not $SkipSetup) {
  # 只查目录不够：node_modules 可能是另一套操作系统（如 WSL/Linux）安装的——
  # Windows 侧缺 .bin\*.cmd 与 Windows 原生模块。以 vite.cmd 作为「本机已装」的判据。
  if (-not (Test-Path "apps/lingq/node_modules/.bin/vite.cmd") -or -not (Test-Path "shell/node_modules/express/package.json")) {
    Write-Host "[1/2] 安装依赖（检测到 Windows 侧依赖缺失或不匹配）..." -ForegroundColor Cyan
    npm.cmd run setup
    if ($LASTEXITCODE -ne 0) {
      Write-Host "[错误] 依赖安装失败，请查看上面的输出。" -ForegroundColor Red
      Read-Host "按回车退出"
      exit 1
    }
  } else {
    Write-Host "依赖已安装（如需重装请手动运行 npm run setup）。" -ForegroundColor Gray
  }
}

Write-Host ""
Write-Host "langRock 统一入口: http://127.0.0.1:4310" -ForegroundColor Cyan
Write-Host "  reader 阅读沉浸  /reader" -ForegroundColor DarkGray
Write-Host "  course 互动课程  /course" -ForegroundColor DarkGray
Write-Host "按 Ctrl+C 停止全部服务。" -ForegroundColor DarkGray
Write-Host ""
npm.cmd run dev
exit $LASTEXITCODE
