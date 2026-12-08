# Ejecutado por la tarea programada "StylerNow respaldo diario". No pide nada ni imprime secretos.
# Descifra (DPAPI) la clave y la conexión guardadas por configurar-respaldo-diario.ps1, las pasa SOLO como
# variables de entorno del proceso hijo y llama a tools/respaldo-diario.mjs.
$ErrorActionPreference = "Stop"
$secretos = Join-Path $env:LOCALAPPDATA "StylerNow\respaldo"
$config = Get-Content (Join-Path $secretos "config.json") -Raw | ConvertFrom-Json

function Read-Secreto([string]$archivo) {
  $seguro = Get-Content (Join-Path $secretos $archivo) | ConvertTo-SecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($seguro)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

$env:BACKUP_CIFRADO_CLAVE = Read-Secreto "clave.dpapi"
$env:DATABASE_URL = Read-Secreto "dburl.dpapi"
$env:BACKUP_DESTINO = $config.destino
$env:BACKUP_RETENCION_DIAS = [string]$config.retencion_dias
$bitacora = Join-Path $secretos "ultima_ejecucion.log"
try {
  Set-Location $config.repo
  # La CLI de Supabase escribe avisos en stderr; en PowerShell 5.1 eso no debe abortar el script.
  $ErrorActionPreference = "Continue"
  & node "tools/respaldo-diario.mjs" *> $bitacora
  $codigo = $LASTEXITCODE
  $ErrorActionPreference = "Stop"
  if ($codigo -ne 0) { throw "El respaldo falló; revisa $bitacora" }
} finally {
  Remove-Item Env:BACKUP_CIFRADO_CLAVE, Env:DATABASE_URL -ErrorAction SilentlyContinue
}
