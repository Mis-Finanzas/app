@echo off
title Mi Finanzas+ — Lanzador Escritorio
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$listening = Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue; " ^
  "if (-not $listening) { Start-Process -FilePath 'python' -ArgumentList '-m','http.server','8080' -WorkingDirectory '%~dp0' -WindowStyle Hidden; Start-Sleep -Milliseconds 600 }; " ^
  "$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'; " ^
  "$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'; " ^
  "if (Test-Path $chrome) { Start-Process $chrome '--app=http://localhost:8080' } " ^
  "elseif (Test-Path $edge) { Start-Process $edge '--app=http://localhost:8080' } " ^
  "else { Start-Process 'http://localhost:8080' }"
