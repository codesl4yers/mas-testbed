param([string]$EnvFile = ".env.local")

$ErrorActionPreference = "Stop"

function Read-EnvValue([string]$Name) {
    $line = Get-Content -LiteralPath $EnvFile | Where-Object {
        $_ -match "^\s*$([regex]::Escape($Name))=(.*)$"
    } | Select-Object -Last 1
    if (-not $line) { return "" }
    return ($line -split "=", 2)[1].Trim()
}

$baseUrl = (Read-EnvValue "MODEL_API_BASE").TrimEnd("/")
$apiKey = Read-EnvValue "MODEL_API_KEY"
if ([string]::IsNullOrWhiteSpace($baseUrl)) { throw "MODEL_API_BASE esta vacio" }
if ([string]::IsNullOrWhiteSpace($apiKey)) { throw "MODEL_API_KEY esta vacio" }

$headers = @{ Authorization = "Bearer $apiKey" }
$models = Invoke-RestMethod -Uri "$baseUrl/models" -Headers $headers
Write-Host "Modelos habilitados por LiteLLM:"
$models.data | Sort-Object id | ForEach-Object { Write-Host "- $($_.id)" }

$proxyRoot = $baseUrl -replace "/v1$", ""
try {
    $info = Invoke-RestMethod -Uri "$proxyRoot/model/info" -Headers $headers
    $rows = @($info.data) | ForEach-Object {
        $modelInfo = $_.model_info
        [pscustomobject]@{
            id = $_.model_name
            input_cost_per_token = $modelInfo.input_cost_per_token
            output_cost_per_token = $modelInfo.output_cost_per_token
        }
    }
    if ($rows.Count -gt 0) {
        Write-Host "`nInformacion de costo publicada por el proxy:"
        $rows | Format-Table -AutoSize
        Write-Host "Multiplica costo/token por 1000000 para llenar las tarifas por millon."
    }
} catch {
    Write-Host "`n/model/info no esta disponible para esta key; solicita las tarifas a ADL."
}
