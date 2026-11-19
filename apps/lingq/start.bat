@echo off
title LingQ 语言学习器
chcp 65001 > nul

echo.
echo  ============================================
echo   LingQ 语言学习器 - 一键启动
echo  ============================================
echo.
echo  正在启动后端服务...
start "LingQ Backend" cmd /k "cd /d %~dp0backend && npm run dev"

timeout /t 3 /nobreak > nul

echo  正在启动前端服务...
start "LingQ Frontend" cmd /k "cd /d %~dp0frontend && npm run start:lan"

timeout /t 7 /nobreak > nul

echo.
echo  ✓ 后端运行在: http://localhost:3001
echo  ✓ 前端运行在: http://localhost:5173
powershell -NoProfile -Command "$entry = [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | Where-Object { $_.OperationalStatus -eq [System.Net.NetworkInformation.OperationalStatus]::Up } | ForEach-Object { $properties = $_.GetIPProperties(); if ($properties.GatewayAddresses.Count -gt 0) { $properties.UnicastAddresses } } | Where-Object { $_.Address.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork -and -not [System.Net.IPAddress]::IsLoopback($_.Address) -and $_.Address.ToString() -notlike '169.254.*' } | Select-Object -First 1; $ip = if ($entry) { $entry.Address.ToString() } else { $null }; if ($ip) { Write-Host (' ✓ 手机局域网访问: http://' + $ip + ':5173') -ForegroundColor Green; Write-Host '   手机与电脑需连接同一局域网；如无法访问，请仅为专用网络放行 TCP 5173。' -ForegroundColor DarkGray } else { Write-Host ' ! 暂未检测到可用的局域网 IPv4 地址；Vite 启动窗口会显示 Network 地址。' -ForegroundColor Yellow }"
echo.
echo  正在打开浏览器...
start "" "http://localhost:5173"

echo.
echo  两个服务已在独立窗口中运行。
echo  关闭对应窗口即可停止服务。
echo.
pause
