# Configuración ÚNICA del respaldo diario (la ejecuta el propietario, a mano, una sola vez).
# - Pide la clave de cifrado y la cadena de conexión de producción (cópialas desde el gestor de contraseñas).
# - Las guarda cifradas con DPAPI de Windows en %LOCALAPPDATA%\StylerNow\respaldo: solo tu usuario de Windows,
#   en este equipo, puede descifrarlas. Nunca quedan en el repositorio ni en la carpeta de Google Drive.
# - Registra la tarea programada diaria.
# Uso: powershell -ExecutionPolicy Bypass -File scripts\respaldo\configurar-respaldo-diario.ps1 -Destino "G:\Mi unidad\StylerNow-respaldos" -Hora "03:00"
param(
  [Parameter(Mandatory = $true)][string]$Destino,
  [string]$Hora = "03:00",
  [int]$RetencionDias = 30
)
$ErrorActionPreference = "Stop"
$repo = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$secretos = Join-Path $env:LOCALAPPDATA "StylerNow\respaldo"
New-Item -ItemType Directory -Force -Path $secretos | Out-Null

$destinoAbs = [System.IO.Path]::GetFullPath($Destino)
if ($destinoAbs.StartsWith($repo, [System.StringComparison]::OrdinalIgnoreCase)) { throw "El destino no puede estar dentro del repositorio." }
if ($destinoAbs.StartsWith($secretos, [System.StringComparison]::OrdinalIgnoreCase)) { throw "El destino no puede ser la carpeta de secretos." }
New-Item -ItemType Directory -Force -Path $destinoAbs | Out-Null

$clave = Read-Host "Clave de cifrado del respaldo (desde el gestor de contraseñas, mínimo 32 caracteres)" -AsSecureString
$url = Read-Host "DATABASE_URL de producción (desde el gestor de contraseñas)" -AsSecureString
$clave | ConvertFrom-SecureString | Set-Content -Encoding ascii (Join-Path $secretos "clave.dpapi")
$url | ConvertFrom-SecureString | Set-Content -Encoding ascii (Join-Path $secretos "dburl.dpapi")
@{ destino = $destinoAbs; retencion_dias = $RetencionDias; repo = $repo } | ConvertTo-Json | Set-Content -Encoding utf8 (Join-Path $secretos "config.json")

$accion = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$repo\scripts\respaldo\respaldo-diario.ps1`""
$disparador = New-ScheduledTaskTrigger -Daily -At $Hora
$ajustes = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 1)
Register-ScheduledTask -TaskName "StylerNow respaldo diario" -Action $accion -Trigger $disparador -Settings $ajustes -Description "Respaldo cifrado de producción hacia Google Drive" -Force | Out-Null
Write-Output "Listo. Tarea 'StylerNow respaldo diario' registrada a las $Hora. Destino: $destinoAbs"
Write-Output "Prueba ahora: Start-ScheduledTask -TaskName 'StylerNow respaldo diario'"
