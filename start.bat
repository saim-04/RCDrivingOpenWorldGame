@echo off
title Countryside RC — Local Server
cd /d "%~dp0"

if not exist node_modules (
  echo Installing dependencies...
  call npm install
)

if not exist public\assets\hdri\summer_sky_1k.hdr (
  echo Downloading CC0 assets from Poly Haven...
  call node download-assets.mjs
)

echo Starting Countryside RC on http://localhost:3000 ...
start "" http://localhost:3000
call npm run dev
pause
