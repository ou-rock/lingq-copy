# LingQ 语言学习器 - 一键启动脚本
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host ""
Write-Host " ============================================" -ForegroundColor Cyan
Write-Host "  LingQ 语言学习器 - 一键启动" -ForegroundColor Cyan
Write-Host " ============================================" -ForegroundColor Cyan
Write-Host ""

# 启动后端
Write-Host " 正在启动后端服务..." -ForegroundColor Yellow
Start-Process "cmd" -ArgumentList "/k title LingQ-Backend && cd /d `"$root\backend`" && npm run dev" -WindowStyle Normal

Start-Sleep -Seconds 3

# 启动前端
Write-Host " 正在启动前端服务..." -ForegroundColor Yellow
Start-Process "cmd" -ArgumentList "/k title LingQ-Frontend && cd /d `"$root\frontend`" && npm run start:lan"

Start-Sleep -Seconds 7

$lanAddressEntry = [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() |
  Where-Object { $_.OperationalStatus -eq [System.Net.NetworkInformation.OperationalStatus]::Up } |
  ForEach-Object {
    $properties = $_.GetIPProperties()
    if ($properties.GatewayAddresses.Count -gt 0) { $properties.UnicastAddresses }
  } |
  Where-Object {
    $_.Address.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork -and
    -not [System.Net.IPAddress]::IsLoopback($_.Address) -and
    $_.Address.ToString() -notlike "169.254.*"
  } |
  Select-Object -First 1
$lanAddress = if ($lanAddressEntry) { $lanAddressEntry.Address.ToString() } else { $null }

Write-Host ""
Write-Host " ✓ 后端运行在: http://localhost:3001" -ForegroundColor Green
Write-Host " ✓ 前端运行在: http://localhost:5173" -ForegroundColor Green
if ($lanAddress) {
  Write-Host " ✓ 手机局域网访问: http://${lanAddress}:5173" -ForegroundColor Green
  Write-Host "   手机与电脑需连接同一局域网；如无法访问，请仅为专用网络放行 TCP 5173。" -ForegroundColor DarkGray
} else {
  Write-Host " ! 暂未检测到可用的局域网 IPv4 地址；Vite 启动窗口会显示 Network 地址。" -ForegroundColor Yellow
}
Write-Host ""
Write-Host " 正在打开浏览器..." -ForegroundColor Yellow
Start-Process "http://localhost:5173"

Write-Host ""
Write-Host " 两个服务已在独立窗口中运行。关闭对应窗口即可停止服务。" -ForegroundColor Cyan
Write-Host ""
