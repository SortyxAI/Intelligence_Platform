<#
.SYNOPSIS
  Builds, smoke-tests and pushes the Sortyx MQTT bridge image to Docker Hub.
.DESCRIPTION
  Uses the Docker Hub login already stored by Docker (run "docker login" once beforehand).
  The image is built from the repository root with services/mqtt-bridge/Dockerfile, started
  locally to check it becomes healthy and shuts down cleanly, then pushed as
  <repository>:<version> and, unless -NoLatest, <repository>:latest.
  Re-running with the same -Version rebuilds and overwrites that tag on Docker Hub.
.PARAMETER Version
  Image tag to build and push, e.g. 1.1.0 or 1.1.0-rc1. Defaults to "version" in package.json.
.PARAMETER Repository
  Docker Hub repository, e.g. myuser/sortyx-mqtt-bridge. Defaults to DOCKERHUB_REPOSITORY in .env,
  otherwise <logged-in Docker Hub user>/sortyx-mqtt-bridge.
.PARAMETER Platform
  Target platform. Defaults to linux/amd64 (Render, Cloud Run, most servers).
.PARAMETER NoLatest
  Do not also tag and push :latest.
.PARAMETER NoCache
  Build without the Docker layer cache.
.PARAMETER SkipSmokeTest
  Skip the local container check before pushing.
.PARAMETER BuildOnly
  Build (and smoke-test) only; push nothing.
.EXAMPLE
  pwsh ./deploy_docker.ps1
.EXAMPLE
  pwsh ./deploy_docker.ps1 -Version 1.2.0
.EXAMPLE
  pwsh ./deploy_docker.ps1 -Version 1.2.0-rc1 -NoLatest -Repository myorg/sortyx-mqtt-bridge
#>
[CmdletBinding()]
param(
  [string]$Version,
  [string]$Repository,
  [string]$Platform = "linux/amd64",
  [switch]$NoLatest,
  [switch]$NoCache,
  [switch]$SkipSmokeTest,
  [switch]$BuildOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$serviceDirectory = $PSScriptRoot
$repositoryRoot = (Resolve-Path (Join-Path $serviceDirectory ".." "..")).Path
$dockerfile = Join-Path $serviceDirectory "Dockerfile"
$defaultImageName = "sortyx-mqtt-bridge"
$dockerHubRegistry = "https://index.docker.io/v1/"

function Invoke-Checked {
  param([string]$Executable, [string[]]$Arguments)
  & $Executable @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "$Executable $($Arguments[0]) failed with exit code $LASTEXITCODE."
  }
}

function Get-EnvFileValue {
  param([string]$Name)
  $envPath = Join-Path $serviceDirectory ".env"
  if (-not (Test-Path -LiteralPath $envPath)) { return "" }
  foreach ($line in Get-Content -LiteralPath $envPath) {
    if ($line.Trim() -match "^$Name\s*=(.*)$") {
      return $Matches[1].Trim().Trim('"').Trim("'")
    }
  }
  return ""
}

function Get-DockerHubUser {
  # Reads only the user name of the existing Docker Hub login (credential helper or config.json).
  $configPath = Join-Path ($env:DOCKER_CONFIG ?? (Join-Path $HOME ".docker")) "config.json"
  if (-not (Test-Path -LiteralPath $configPath)) { return "" }
  $config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json

  $helper = $null
  if ($config.PSObject.Properties["credHelpers"] -and $config.credHelpers.PSObject.Properties[$dockerHubRegistry]) {
    $helper = $config.credHelpers.$dockerHubRegistry
  }
  elseif ($config.PSObject.Properties["credsStore"]) {
    $helper = $config.credsStore
  }

  if ($helper) {
    $helperExe = "docker-credential-$helper"
    if (-not (Get-Command $helperExe -ErrorAction SilentlyContinue)) { return "" }
    $output = $dockerHubRegistry | & $helperExe get 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $output) { return "" }
    return [string](($output | Out-String) | ConvertFrom-Json).Username
  }

  if ($config.PSObject.Properties["auths"] -and $config.auths.PSObject.Properties[$dockerHubRegistry]) {
    $entry = $config.auths.$dockerHubRegistry
    if ($entry.PSObject.Properties["auth"] -and $entry.auth) {
      $decoded = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($entry.auth))
      return $decoded.Split(":", 2)[0]
    }
  }
  return ""
}

function Test-BridgeImage {
  param([string]$Image)
  # Starts the image with MQTT/TTN/offline checks disabled (no external connections), waits for the
  # image's own HEALTHCHECK to pass, then checks that SIGTERM produces a clean exit (code 0).
  $name = "sortyx-bridge-smoke-$PID"
  Write-Host "Smoke-testing $Image ..."
  Invoke-Checked "docker" @(
    "run", "--detach", "--name", $name, "--platform", $Platform,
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

# --- Preconditions -------------------------------------------------------------------------------
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw "Docker CLI not found on PATH." }
& docker info --format "{{.ServerVersion}}" *> $null
if ($LASTEXITCODE -ne 0) { throw "Docker daemon is not running. Start Docker Desktop and retry." }
foreach ($required in @($dockerfile, (Join-Path $serviceDirectory "emqxsl-ca.crt"), (Join-Path $repositoryRoot "package-lock.json"))) {
  if (-not (Test-Path -LiteralPath $required)) { throw "Required file not found: $required" }
}

# --- Version -------------------------------------------------------------------------------------
if (-not $Version) {
  $Version = [string](Get-Content -LiteralPath (Join-Path $serviceDirectory "package.json") -Raw | ConvertFrom-Json).version
}
$Version = $Version.Trim().TrimStart("v")
if ($Version -notmatch '^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$') {
  throw "Invalid version '$Version'. Use letters, digits, '.', '-' or '_' (e.g. 1.2.0 or 1.2.0-rc1)."
}
if ($Version -eq "latest") { throw "Use a real version number; :latest is added automatically." }

# --- Repository ----------------------------------------------------------------------------------
$hubUser = Get-DockerHubUser
if (-not $Repository) { $Repository = Get-EnvFileValue "DOCKERHUB_REPOSITORY" }
if (-not $Repository) {
  if (-not $hubUser) {
    throw "Could not determine the Docker Hub user. Run 'docker login' or pass -Repository <user>/$defaultImageName."
  }
  $Repository = "$hubUser/$defaultImageName"
}
$Repository = $Repository.ToLowerInvariant()
if ($Repository -notmatch '^[a-z0-9]+([._-][a-z0-9]+)*/[a-z0-9]+([._-][a-z0-9]+)*$') {
  throw "Invalid repository '$Repository'. Expected <namespace>/<name>, e.g. myuser/$defaultImageName."
}
if (-not $BuildOnly -and -not $hubUser) {
  throw "No Docker Hub login found. Run 'docker login' first."
}

$versionImage = "${Repository}:${Version}"
$latestImage = "${Repository}:latest"
$tags = @($versionImage)
if (-not $NoLatest) { $tags += $latestImage }

Write-Host "Repository : $Repository"
Write-Host "Version    : $Version"
Write-Host "Platform   : $Platform"
Write-Host "Tags       : $($tags -join ', ')"
if ($hubUser) { Write-Host "Docker Hub : logged in as $hubUser" }

# --- Build ---------------------------------------------------------------------------------------
$buildArgs = @(
  "build", "--platform", $Platform, "--file", $dockerfile, "--pull",
  "--label", "org.opencontainers.image.title=$defaultImageName",
  "--label", "org.opencontainers.image.version=$Version",
  "--label", "org.opencontainers.image.created=$((Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'))"
)
if ($NoCache) { $buildArgs += "--no-cache" }
foreach ($tag in $tags) { $buildArgs += @("--tag", $tag) }
$buildArgs += $repositoryRoot

Write-Host "`nBuilding $versionImage ..."
Invoke-Checked "docker" $buildArgs

if (-not $SkipSmokeTest) { Test-BridgeImage $versionImage }

if ($BuildOnly) {
  Write-Host "`nBuild complete (nothing pushed): $($tags -join ', ')"
  exit 0
}

# --- Push ----------------------------------------------------------------------------------------
foreach ($tag in $tags) {
  Write-Host "`nPushing $tag ..."
  Invoke-Checked "docker" @("push", $tag)
}

$digest = ((& docker image inspect --format "{{range .RepoDigests}}{{println .}}{{end}}" $versionImage) | Where-Object { $_ -like "$Repository@*" } | Select-Object -First 1)
Write-Host "`nPushed: $($tags -join ', ')"
if ($digest) { Write-Host "Digest: $digest" }
Write-Host "Docker Hub: https://hub.docker.com/r/$Repository/tags"
