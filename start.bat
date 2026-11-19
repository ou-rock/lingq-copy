@echo off
REM ============================================================
REM  合并项目一键启动（LingQ + 沉浸语 Immerso）
REM    1. 首次运行自动安装两个应用的依赖（npm run setup）
REM    2. 同时拉起：LingQ 后端 3001 / LingQ 前端 5173 / Immerso 3210
REM  跳过安装直接启动：start.bat skip-setup
REM ============================================================
cd /d %~dp0

where npm >nul 2>nul
if errorlevel 1 (
  echo [错误] 未找到 npm，请先安装 Node.js 22+ 。
  pause
  exit /b 1
)

if /i "%1"=="skip-setup" goto dev

if not exist "apps\lingq\node_modules" (
  echo [1/2] 安装 LingQ 依赖...
  call npm run setup
  if errorlevel 1 (
    echo [错误] 依赖安装失败，请查看上面的输出。
    pause
    exit /b 1
  )
) else (
  echo 依赖已安装（如需重装请手动运行 npm run setup）。
)

:dev
echo.
echo 启动三个服务：LingQ API http://127.0.0.1:3001 ^| LingQ Web http://127.0.0.1:5173 ^| Immerso http://127.0.0.1:3210
echo 按 Ctrl+C 停止全部服务。
echo.
call npm run dev
pause
