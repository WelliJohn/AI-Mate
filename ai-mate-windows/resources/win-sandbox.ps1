param([Parameter(Mandatory = $true)][string]$RequestPath)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

try {
  $source = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'win-sandbox.cs'), [Text.Encoding]::UTF8)
  Add-Type -TypeDefinition $source -ReferencedAssemblies @('System.Web.Extensions')
  $json = [IO.File]::ReadAllText($RequestPath, [Text.Encoding]::UTF8)
  $serializer = New-Object Web.Script.Serialization.JavaScriptSerializer
  $serializer.MaxJsonLength = 64 * 1024 * 1024
  $request = $serializer.Deserialize($json, [AiMateSandbox.SandboxRequest])
  $sid = [AiMateSandbox.SandboxProcess]::EnsureProfile()
  $icacls = Join-Path $env:SystemRoot 'System32\icacls.exe'
  foreach ($root in @($request.ReadRoots)) {
    if ($root -and (Test-Path -LiteralPath $root)) {
      & $icacls $root /grant "*${sid}:(OI)(CI)(RX)" /T /C /Q | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Unable to grant sandbox read access: $root" }
    }
  }
  foreach ($root in @($request.WriteRoots)) {
    if ($root -and (Test-Path -LiteralPath $root)) {
      & $icacls $root /grant "*${sid}:(OI)(CI)(M)" /T /C /Q | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Unable to grant sandbox write access: $root" }
    }
  }
  [Console]::Out.Write([AiMateSandbox.SandboxProcess]::Run($json))
} catch {
  [Console]::Error.WriteLine("Sandbox failed: $($_.Exception.Message)")
  exit 1
}
