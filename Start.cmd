@echo off
cd /d "%~dp0"
where node >nul 2>&1 || (echo Install Node.js 24 first. & pause & exit /b 1)
if not exist data\owner.json (
powershell -NoProfile -Command "$p=Read-Host 'Create your Nestory password, at least 10 characters' -AsSecureString; $env:NESTORY_PASSWORD=[System.Net.NetworkCredential]::new('', $p).Password; if ($env:NESTORY_PASSWORD.Length -lt 10) {throw 'Too short'}; node server.mjs"
) else (
node server.mjs
)
pause
