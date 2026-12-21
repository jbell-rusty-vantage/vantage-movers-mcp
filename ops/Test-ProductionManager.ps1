#Requires -Version 7.0
# Run the read-only manager contracts using the current operator's protected credential.
$ErrorActionPreference = 'Stop'
$cache = Join-Path $env:LOCALAPPDATA 'Vantage/Secrets/Operator/mcp-production-2026-12.dpapi'
$prior = $env:VANTAGE_MCP_KEY
Push-Location (Split-Path $PSScriptRoot)
try {
    $bytes = [Security.Cryptography.ProtectedData]::Unprotect(
        [IO.File]::ReadAllBytes($cache), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser
    )
    $env:VANTAGE_MCP_KEY = [Text.Encoding]::UTF8.GetString($bytes)
    node --import tsx ops/verify-manager-mcp.ts https://vantage-movers-mcp.vercel.app/api/manager-mcp
    if ($LASTEXITCODE -ne 0) { throw 'Production Manager MCP checks failed.' }
} finally {
    if ($bytes) { [Array]::Clear($bytes) }
    $env:VANTAGE_MCP_KEY = $prior
    Pop-Location
}
