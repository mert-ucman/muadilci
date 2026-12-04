# Yerel Firebase emulator'larını başlatır (sistem Java'sı 1.8; emulator JDK 21 ister).
# Kullanım (proje kökünden): & .\scripts\emulator\start-emulators.ps1
# Ardından başka bir terminalde: node scripts/emulator/seed.mjs ; node scripts/backfill_rewards.mjs --emulator --write
$env:JAVA_HOME = Join-Path $HOME 'tools\jdk-21'
$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
Set-Location (Join-Path $PSScriptRoot '..\..')
firebase emulators:start --only auth,firestore,functions,storage,pubsub --project muadilci-890e4
