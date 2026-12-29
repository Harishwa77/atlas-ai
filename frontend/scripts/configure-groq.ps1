$ErrorActionPreference = "Stop"

$secureKey = Read-Host "Paste your Groq API key (input is hidden)" -AsSecureString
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

$envPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot "..\.env"))
$lines = if (Test-Path -LiteralPath $envPath) {
  [System.IO.File]::ReadAllLines($envPath)
} else {
  @()
}

foreach ($name in @("GROQ_API_KEY", "GROQ_MODEL")) {
  $value = if ($name -eq "GROQ_API_KEY") { $apiKey } else { "openai/gpt-oss-20b" }
  $line = "$name=$value"
  $found = $false
  for ($i = 0; $i -lt $lines.Length; $i++) {
    if ($lines[$i] -match "^\s*(?:export\s+)?$name\s*=") {
      $lines[$i] = $line
      $found = $true
      break
    }
  }
  if (-not $found) { $lines = @($lines) + $line }
}

[System.IO.File]::WriteAllLines($envPath, $lines, [System.Text.UTF8Encoding]::new($false))
$apiKey = $null
Write-Host "Saved Groq configuration to frontend/.env. The key was not printed. Restart the app to load it."
