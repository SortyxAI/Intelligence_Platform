[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = "Medium")]
param(
  [switch]$ValidateOnly,
  [string]$Only
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$envPath = Join-Path $PSScriptRoot ".env"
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

function Add-SecretSpec {
  param(
    [string]$RuntimeName,
    [string]$SecretNameVariable,
    [bool]$Required
  )

  $value = Get-ConfigValue $RuntimeName
  if (-not $value) {
    if ($Required) { throw "$RuntimeName is required but empty in .env." }
    return
  }
  $isPlaceholder = $value -match '^(your[-_]|sb_secret_\.\.\.|replace[-_]?me|local-development-only|re_x{3,}$|123456:ABC-DEF)'
  if ($isPlaceholder) {
    if ($Required) { throw "$RuntimeName still contains an example placeholder. Set its real value in .env." }
    Write-Warning "$RuntimeName contains an example placeholder and will be skipped."
    return
  }

  $secretName = Get-ConfigValue $SecretNameVariable
  if (-not $secretName) { throw "$SecretNameVariable is required when $RuntimeName is set." }
  if ($secretName -notmatch '^[A-Za-z0-9_-]+$') { throw "$SecretNameVariable contains an invalid Secret Manager name." }

  $secretSpecs.Add([pscustomobject]@{
    RuntimeName = $RuntimeName
    SecretName = $secretName
    Value = $value
  })
}

function Invoke-Gcloud {
  param([string[]]$Arguments)
  & gcloud @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "gcloud failed with exit code $LASTEXITCODE."
  }
}

function Get-GcloudOutput {
  param([string[]]$Arguments)
  $output = & gcloud @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "gcloud failed with exit code $LASTEXITCODE."
  }
  return @(($output | ForEach-Object { ([string]$_).Trim() }) | Where-Object { $_ })
}

function Add-SecretVersion {
  param(
    [string]$SecretName,
    [string]$Project,
    [string]$Value
  )

  $gcloudPath = (Get-Command gcloud -ErrorAction Stop).Source
  $startInfo = [System.Diagnostics.ProcessStartInfo]::new()
  $startInfo.FileName = $gcloudPath
  $startInfo.UseShellExecute = $false
  $startInfo.CreateNoWindow = $true
  $startInfo.RedirectStandardInput = $true
  $startInfo.RedirectStandardOutput = $true
  $startInfo.RedirectStandardError = $true
  foreach ($argument in @(
    "secrets", "versions", "add", $SecretName,
    "--data-file=-", "--project=$Project", "--quiet"
  )) {
    $startInfo.ArgumentList.Add($argument)
  }

  $process = [System.Diagnostics.Process]::new()
  $process.StartInfo = $startInfo
  if (-not $process.Start()) { throw "Could not start gcloud to update secret $SecretName." }

  $stdoutTask = $process.StandardOutput.ReadToEndAsync()
  $stderrTask = $process.StandardError.ReadToEndAsync()
  $process.StandardInput.Write($Value)
  $process.StandardInput.Close()
  $process.WaitForExit()

  $null = $stdoutTask.GetAwaiter().GetResult()
  $stderr = $stderrTask.GetAwaiter().GetResult()
  if ($process.ExitCode -ne 0) {
    throw "Failed to add a version for Secret Manager secret '$SecretName': $($stderr.Trim())"
  }
}

$project = Get-ConfigValue "GCP_PROJECT_ID"
if (-not $project) { $project = (Get-GcloudOutput @("config", "get-value", "project")) -join "" }
if (-not $project -or $project -eq "(unset)") { throw "Set GCP_PROJECT_ID in .env or configure an active gcloud project." }

$mqttEnabled = Get-ConfigBoolean "MQTT_ENABLED" $true
$ttnEnabled = Get-ConfigBoolean "TTN_ENABLED" $false
$secretSpecs = [System.Collections.Generic.List[object]]::new()

Add-SecretSpec "SUPABASE_SECRET_KEY" "SUPABASE_SECRET_NAME" $true
if ($mqttEnabled) {
  Add-SecretSpec "MQTT_USER" "MQTT_USER_SECRET_NAME" $false
  Add-SecretSpec "MQTT_PASS" "MQTT_PASS_SECRET_NAME" $true
}
if ($ttnEnabled) {
  Add-SecretSpec "TTN_API_KEY" "TTN_API_KEY_SECRET_NAME" $true
}

foreach ($optionalSecret in @(
  @{ RuntimeName = "RESEND_API_KEY"; SecretNameVariable = "RESEND_API_KEY_SECRET_NAME" },
  @{ RuntimeName = "TELEGRAM_BOT_TOKEN"; SecretNameVariable = "TELEGRAM_BOT_TOKEN_SECRET_NAME" },
  @{ RuntimeName = "CALLMEBOT_API_KEY"; SecretNameVariable = "CALLMEBOT_API_KEY_SECRET_NAME" }
)) {
  Add-SecretSpec $optionalSecret.RuntimeName $optionalSecret.SecretNameVariable $false
}

if ($Only) {
  $secretSpecs = [System.Collections.Generic.List[object]]::new(@($secretSpecs | Where-Object RuntimeName -eq $Only))
  if ($secretSpecs.Count -eq 0) { throw "No configured secret maps to '$Only'. Check .env and enabled broker settings." }
}

if ($secretSpecs.Count -eq 0) { throw "No configured secrets were found in .env." }

if ($ValidateOnly) {
  Write-Host "Configuration valid for project $project. Secret values are set and will not be printed."
  foreach ($spec in $secretSpecs) {
    Write-Host "$($spec.RuntimeName) -> Secret Manager '$($spec.SecretName)'"
  }
  exit 0
}

$activeAccount = (Get-GcloudOutput @("auth", "list", "--filter=status:ACTIVE", "--format=value(account)")) -join ""
if (-not $activeAccount) { throw "Authenticate with gcloud auth login before syncing secrets." }

if ($PSCmdlet.ShouldProcess("Secret Manager in project '$project'", "Enable Secret Manager API")) {
  Invoke-Gcloud @("services", "enable", "secretmanager.googleapis.com", "--project=$project", "--quiet")
}

$existingNames = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
foreach ($name in Get-GcloudOutput @("secrets", "list", "--project=$project", "--format=value(name)")) {
  [void]$existingNames.Add($name)
}

foreach ($spec in $secretSpecs) {
  if (-not $existingNames.Contains($spec.SecretName)) {
    if ($PSCmdlet.ShouldProcess("Secret Manager secret '$($spec.SecretName)'", "Create")) {
      Invoke-Gcloud @("secrets", "create", $spec.SecretName, "--replication-policy=automatic", "--project=$project", "--quiet")
      [void]$existingNames.Add($spec.SecretName)
    }
  }

  if ($PSCmdlet.ShouldProcess("Secret Manager secret '$($spec.SecretName)'", "Add new version from $($spec.RuntimeName)")) {
    Add-SecretVersion -SecretName $spec.SecretName -Project $project -Value $spec.Value
    Write-Host "Added a new version for '$($spec.SecretName)'. Value remains redacted."
  }
}