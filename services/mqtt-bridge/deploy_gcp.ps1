<#
.SYNOPSIS
  Builds, smoke-tests and deploys the Sortyx MQTT bridge to Cloud Run.
.PARAMETER ValidateOnly
  Check .env configuration and exit (no Docker or gcloud changes).
.PARAMETER BuildOnly
  Build the image and run the local smoke test, then exit (nothing is pushed or deployed).
.PARAMETER SkipSmokeTest
  Skip the local container smoke test before pushing.
#>
[CmdletBinding()]
param(
  [switch]$ValidateOnly,
  [switch]$BuildOnly,
  [switch]$SkipSmokeTest
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$serviceDirectory = $PSScriptRoot
$repositoryRoot = (Resolve-Path (Join-Path $serviceDirectory "..\..")).Path
$envPath = Join-Path $serviceDirectory ".env"

if (-not (Test-Path -LiteralPath $envPath)) {
  throw "Missing $envPath. Copy .env.example to .env and configure it first."
}

$config = @{}
foreach ($line in Get-Content -LiteralPath $envPath) {
  $trimmed = $line.Trim()
  if (-not $trimmed -or $trimmed.StartsWith("#")) { continue }
  if ($trimmed -match '^([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$') {
    $name = $Matches[1]
    $value = $Matches[2].Trim()
    if ($value.Length -ge 2 -and (($value[0] -eq '"' -and $value[-1] -eq '"') -or ($value[0] -eq "'" -and $value[-1] -eq "'"))) {
      $value = $value.Substring(1, $value.Length - 2)
    }
    $config[$name] = $value
  }
}

function Get-ConfigValue {
  param([string]$Name, [string]$DefaultValue = "")
  if ($config.ContainsKey($Name) -and -not [string]::IsNullOrWhiteSpace([string]$config[$Name])) {
    return [string]$config[$Name]
  }
  return $DefaultValue
}

function Get-ConfigBoolean {
  param([string]$Name, [bool]$DefaultValue)
  $value = Get-ConfigValue $Name
  if (-not $value) { return $DefaultValue }
  switch -Regex ($value.ToLowerInvariant()) {
    '^(true|1|yes|on)$' { return $true }
    '^(false|0|no|off)$' { return $false }
    default { throw "$Name must be true or false." }
  }
}

function Invoke-Checked {
  param([string]$Executable, [string[]]$Arguments)
  & $Executable @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "$Executable failed with exit code $LASTEXITCODE."
  }
}

function Test-BridgeImage {
  param([string]$Image)
  # Starts the image with MQTT/TTN/offline checks disabled (no external connections), waits for the
  # image's own HEALTHCHECK to pass, then checks that SIGTERM produces a clean exit (code 0).
  $name = "sortyx-bridge-smoke-$PID"
  Write-Host "Smoke-testing $Image ..."
  Invoke-Checked "docker" @(
    "run", "--detach", "--name", $name,
    "--health-interval=2s", "--health-start-period=1s", "--health-retries=3",
    "--env", "MQTT_ENABLED=false", "--env", "TTN_ENABLED=false", "--env", "OFFLINE_CHECKS_ENABLED=false",
    "--env", "SUPABASE_URL=https://example.invalid", "--env", "SUPABASE_SECRET_KEY=smoke-test",
    $Image
  ) | Out-Null
  try {
    $status = ""
    for ($i = 0; $i -lt 30 -and $status -ne "healthy" -and $status -ne "unhealthy"; $i++) {
      Start-Sleep -Seconds 1
      $status = ((& docker inspect --format "{{.State.Health.Status}}" $name) | Out-String).Trim()
    }
    if ($status -ne "healthy") {
      & docker logs $name 2>&1 | Write-Host
      throw "Image smoke test failed: container health is '$status'."
    }
    Invoke-Checked "docker" @("stop", "--time", "15", $name) | Out-Null
    $exitCode = ((& docker inspect --format "{{.State.ExitCode}}" $name) | Out-String).Trim()
    if ($exitCode -ne "0") {
      & docker logs $name 2>&1 | Write-Host
      throw "Image smoke test failed: exit code $exitCode after SIGTERM (expected a clean shutdown)."
    }
    Write-Host "Smoke test passed: healthy, clean shutdown."
  }
  finally {
    & docker rm --force $name 2>&1 | Out-Null
  }
}

function Get-CheckedOutput {
  param([string]$Executable, [string[]]$Arguments)
  $output = & $Executable @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "$Executable failed with exit code $LASTEXITCODE."
  }
  return (($output | Out-String).Trim())
}

$project = Get-ConfigValue "GCP_PROJECT_ID"
if (-not $project) { $project = Get-CheckedOutput "gcloud" @("config", "get-value", "project") }
if (-not $project -or $project -eq "(unset)") { throw "Set GCP_PROJECT_ID in .env or configure an active gcloud project." }

$region = Get-ConfigValue "GCP_REGION"
if (-not $region) { $region = Get-CheckedOutput "gcloud" @("config", "get-value", "run/region") }
if (-not $region -or $region -eq "(unset)") { throw "Set GCP_REGION in .env or configure a gcloud Cloud Run region." }

$repository = Get-ConfigValue "GCP_ARTIFACT_REPOSITORY" "cloud-run-source-deploy"
$serviceName = Get-ConfigValue "CLOUD_RUN_SERVICE" "sortyx-mqtt-bridge"
$mqttEnabled = Get-ConfigBoolean "MQTT_ENABLED" $true
$ttnEnabled = Get-ConfigBoolean "TTN_ENABLED" $false
$offlineChecksEnabled = Get-ConfigBoolean "OFFLINE_CHECKS_ENABLED" $true
$mqttUrl = Get-ConfigValue "MQTT_URL"
$mqttCaFile = Get-ConfigValue "MQTT_CA_FILE" "./emqxsl-ca.crt"
$mqttQos = Get-ConfigValue "MQTT_QOS" "1"

if ($mqttEnabled) {
  if (-not $mqttUrl.StartsWith("mqtts://", [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "MQTT_URL must use mqtts:// for certificate-verified Cloud Run connections."
  }
  $caPath = [System.IO.Path]::GetFullPath((Join-Path $serviceDirectory $mqttCaFile))
  if (-not (Test-Path -LiteralPath $caPath)) { throw "MQTT CA certificate not found: $caPath" }
  $parsedQos = 0
  if (-not [int]::TryParse($mqttQos, [ref]$parsedQos) -or $parsedQos -lt 0 -or $parsedQos -gt 2) {
    throw "MQTT_QOS must be 0, 1, or 2."
  }
}

$secretMappings = [System.Collections.Generic.List[string]]::new()
$secretNames = [System.Collections.Generic.List[string]]::new()

function Add-SecretMapping {
  param([string]$RuntimeName, [string]$ConfigName, [bool]$Required)
  $secretName = Get-ConfigValue $ConfigName
  if (-not $secretName) {
    if ($Required) { throw "Set $ConfigName to a pre-created Secret Manager name in .env." }
    return
  }
  if ($secretName -notmatch '^[A-Za-z0-9_-]+$') { throw "$ConfigName contains an invalid Secret Manager name." }
  $secretMappings.Add("${RuntimeName}=${secretName}:latest")
  if (-not $secretNames.Contains($secretName)) { $secretNames.Add($secretName) }
}

Add-SecretMapping "SUPABASE_SECRET_KEY" "SUPABASE_SECRET_NAME" $true
if ($mqttEnabled) {
  Add-SecretMapping "MQTT_USER" "MQTT_USER_SECRET_NAME" ([bool](Get-ConfigValue "MQTT_USER"))
  Add-SecretMapping "MQTT_PASS" "MQTT_PASS_SECRET_NAME" $true
}
if ($ttnEnabled) {
  Add-SecretMapping "TTN_API_KEY" "TTN_API_KEY_SECRET_NAME" $true
}

foreach ($optionalSecret in @(
  @{ RuntimeName = "RESEND_API_KEY"; ConfigName = "RESEND_API_KEY_SECRET_NAME" },
  @{ RuntimeName = "TELEGRAM_BOT_TOKEN"; ConfigName = "TELEGRAM_BOT_TOKEN_SECRET_NAME" },
  @{ RuntimeName = "CALLMEBOT_API_KEY"; ConfigName = "CALLMEBOT_API_KEY_SECRET_NAME" }
)) {
  if (Get-ConfigValue $optionalSecret.RuntimeName) {
    Add-SecretMapping $optionalSecret.RuntimeName $optionalSecret.ConfigName $true
  }
}

if ($ValidateOnly) {
  Write-Host "Configuration valid: project=$project region=$region service=$serviceName"
  Write-Host "MQTT enabled=$mqttEnabled; TTN enabled=$ttnEnabled; secret references configured=$($secretNames.Count)"
  exit 0
}

# Build and test locally first, so a broken image never reaches Artifact Registry or Cloud Run.
$registryHost = "$region-docker.pkg.dev"
$imageTag = Get-ConfigValue "DEPLOY_IMAGE_TAG" (Get-Date -Format "yyyyMMddHHmmss")
$image = "${registryHost}/${project}/${repository}/${serviceName}:${imageTag}"
$dockerfile = Join-Path $serviceDirectory "Dockerfile"
Invoke-Checked "docker" @("build", "--platform", "linux/amd64", "--file", $dockerfile, "--tag", $image, $repositoryRoot)
if (-not $SkipSmokeTest) { Test-BridgeImage $image }

if ($BuildOnly) {
  Write-Host "Build complete (not pushed or deployed): $image"
  exit 0
}

$activeAccount = Get-CheckedOutput "gcloud" @("auth", "list", "--filter=status:ACTIVE", "--format=value(account)")
if (-not $activeAccount) { throw "Authenticate with gcloud auth login before deployment." }

$projectNumber = Get-CheckedOutput "gcloud" @("projects", "describe", $project, "--format=value(projectNumber)")
$serviceAccount = Get-ConfigValue "CLOUD_RUN_SERVICE_ACCOUNT"
if (-not $serviceAccount) { $serviceAccount = "$projectNumber-compute@developer.gserviceaccount.com" }

foreach ($secretName in $secretNames) {
  $null = Get-CheckedOutput "gcloud" @("secrets", "describe", $secretName, "--project=$project", "--format=value(name)")
}

Invoke-Checked "gcloud" @("services", "enable", "run.googleapis.com", "artifactregistry.googleapis.com", "secretmanager.googleapis.com", "--project=$project", "--quiet")

$null = & gcloud artifacts repositories describe $repository --project=$project --location=$region --format="value(name)" 2>$null
if ($LASTEXITCODE -ne 0) {
  Invoke-Checked "gcloud" @("artifacts", "repositories", "create", $repository, "--repository-format=docker", "--location=$region", "--description=Sortyx Cloud Run images", "--project=$project", "--quiet")
}

foreach ($secretName in $secretNames) {
  Invoke-Checked "gcloud" @("secrets", "add-iam-policy-binding", $secretName, "--member=serviceAccount:$serviceAccount", "--role=roles/secretmanager.secretAccessor", "--project=$project", "--quiet")
}

Invoke-Checked "gcloud" @("auth", "configure-docker", $registryHost, "--quiet")
Invoke-Checked "docker" @("push", $image)

$runtimeEnv = [System.Collections.Generic.List[string]]::new()
function Add-RuntimeEnv {
  param([string]$Name, [string]$Value)
  if ($null -eq $Value -or $Value.Contains("|")) { throw "Invalid value for runtime environment variable $Name." }
  $runtimeEnv.Add("${Name}=${Value}")
}

Add-RuntimeEnv "SUPABASE_URL" (Get-ConfigValue "SUPABASE_URL")
Add-RuntimeEnv "MQTT_ENABLED" ([string]$mqttEnabled).ToLowerInvariant()
Add-RuntimeEnv "MQTT_URL" $mqttUrl
Add-RuntimeEnv "MQTT_TOPIC_TELEMETRY" (Get-ConfigValue "MQTT_TOPIC_TELEMETRY" "sortyx/bins/+/telemetry")
Add-RuntimeEnv "MQTT_QOS" $mqttQos
Add-RuntimeEnv "MQTT_CA_FILE" $mqttCaFile
Add-RuntimeEnv "TTN_ENABLED" ([string]$ttnEnabled).ToLowerInvariant()
Add-RuntimeEnv "OFFLINE_CHECKS_ENABLED" ([string]$offlineChecksEnabled).ToLowerInvariant()
Add-RuntimeEnv "NODE_ENV" "production"
Add-RuntimeEnv "FROM_EMAIL" (Get-ConfigValue "FROM_EMAIL" "Sortyx <noreply@sortyx.com>")
if ($ttnEnabled) {
  Add-RuntimeEnv "TTN_APP_ID" (Get-ConfigValue "TTN_APP_ID")
  Add-RuntimeEnv "TTN_BROKER" (Get-ConfigValue "TTN_BROKER" "nam1.cloud.thethings.network")
  Add-RuntimeEnv "TTN_PORT" (Get-ConfigValue "TTN_PORT" "8883")
}

$envArgument = "^|^" + ($runtimeEnv -join "|")
$secretsArgument = $secretMappings -join ","
$deployArguments = @(
  "run", "deploy", $serviceName,
  "--image", $image,
  "--project=$project",
  "--region=$region",
  "--platform=managed",
  "--execution-environment=gen2",
  "--port=8080",
  "--cpu=1",
  "--memory=512Mi",
  "--timeout=3600s",
  "--min=$((Get-ConfigValue 'GCP_MIN_INSTANCES' '1'))",
  "--max=$((Get-ConfigValue 'GCP_MAX_INSTANCES' '1'))",
  "--no-cpu-throttling",
  "--no-allow-unauthenticated",
  "--service-account=$serviceAccount",
  "--set-env-vars=$envArgument",
  "--set-secrets=$secretsArgument",
  "--quiet"
)
Invoke-Checked "gcloud" $deployArguments

$serviceUrl = Get-CheckedOutput "gcloud" @("run", "services", "describe", $serviceName, "--project=$project", "--region=$region", "--format=value(status.url)")
Write-Host "Deployment complete: $serviceUrl"