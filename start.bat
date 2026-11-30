@echo off
setlocal
for /f "tokens=2 delims=:" %%P in ('chcp') do set "langrockPrevCodePage=%%P"
@chcp 65001 >nul
REM ============================================================
REM  langRock 一键启动（统一入口）
REM    1. 首次运行自动安装依赖（npm run setup）
REM    2. 拉起统一网关 shell → http://127.0.0.1:4310
REM       （reader 阅读沉浸 /reader，course 互动课程 /course）
REM  跳过安装直接启动：start.bat skip-setup
REM ============================================================
cd /d %~dp0

where npm >nul 2>nul
if errorlevel 1 (
  echo [错误] 未找到 npm，请先安装 Node.js 22+ 。
  pause
  set "langrockExit=1"
  goto finish
)

if /i "%1"=="skip-setup" goto dev

REM 只查目录不够：node_modules 可能是另一套操作系统（如 WSL/Linux）安装的——
REM Windows 侧缺 .bin\*.cmd 与 Windows 原生模块，会在 npm run dev 时才报
IF EXIST "apps\lingq\node_modules\.bin\vite.cmd" IF EXIST "shell\node_modules\express\package.json" (
  echo 依赖已安装（如需重装请手动运行 npm run setup）。
  goto dev
)
(
  echo [1/2] 安装依赖（检测到 Windows 侧依赖缺失或不匹配）...
  call npm run setup
  if errorlevel 1 (
    echo [错误] 依赖安装失败，请查看上面的输出。
    pause
  set "langrockExit=1"
  goto finish
  )
)

:dev
echo.
echo langRock 统一入口: http://127.0.0.1:4310
echo   reader 阅读沉浸  /reader
echo   course 互动课程  /course
echo 按 Ctrl+C 停止全部服务。
echo.
call npm run dev
set "langrockExit=%errorlevel%"
pause
:finish
if defined langrockPrevCodePage chcp %langrockPrevCodePage% >nul
exit /b %langrockExit%
