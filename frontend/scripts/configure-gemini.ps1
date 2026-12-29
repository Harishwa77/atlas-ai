$ErrorActionPreference = "Stop"

$secureKey = Read-Host "Paste a NEW Gemini API key (input is hidden)" -AsSecureString
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
try {
  $apiKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer).Trim()
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
  $secureKey.Dispose()
}

if ([string]::IsNullOrWhiteSpace($apiKey)) {
  throw "No key entered. The .env file was not changed."
}

$envPath = Join-Path $PSScriptRoot "..\.env"
$envPath = [System.IO.Path]::GetFullPath($envPath)
$lines = if (Test-Path -LiteralPath $envPath) {
  [System.IO.File]::ReadAllLines($envPath)
} else {
  @()
}

$keyLine = "GEMINI_API_KEY=$apiKey"
$found = $false
for ($i = 0; $i -lt $lines.Length; $i++) {
  if ($lines[$i] -match '^\s*(?:export\s+)?GEMINI_API_KEY\s*=') {
    $lines[$i] = $keyLine
    $found = $true
    break
  }
}
if (-not $found) {
  $lines = @($lines) + $keyLine
}

[System.IO.File]::WriteAllLines($envPath, $lines, [System.Text.UTF8Encoding]::new($false))
$apiKey = $null
Write-Host "Saved Gemini key to frontend/.env. The key was not printed. Restart the existing Next.js dev server to load it."
