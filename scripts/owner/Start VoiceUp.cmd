@echo off
rem Double-click: starts VoiceUp at http://localhost:5173 and replaces an earlier VoiceUp preview on that port.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Start-VoiceUp.ps1" -StopOldPreviews %*
pause
