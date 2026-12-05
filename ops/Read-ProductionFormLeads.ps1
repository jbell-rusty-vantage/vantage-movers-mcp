#Requires -Version 7.0
[CmdletBinding()]
param(
    [ValidateSet('manager-mcp', 'mcp')]
    [string]$Endpoint = 'manager-mcp',
    [ValidateRange(1, 5)]
    [int]$Limit = 3
)

$ErrorActionPreference = 'Stop'
$cache = Join-Path $env:LOCALAPPDATA 'Vantage/Secrets/Operator/mcp-production-2026-12.dpapi'
$uri = "https://vantage-movers-mcp.vercel.app/api/$Endpoint"

function Invoke-McpRpc($Method, $Id, $Params) {
    $payload = @{ jsonrpc = '2.0'; method = $Method; params = $Params }
    if ($null -ne $Id) { $payload.id = $Id }
    $response = Invoke-WebRequest -Uri $uri -Method Post -Headers $headers -ContentType 'application/json' `
        -Body (ConvertTo-Json -InputObject $payload -Depth 8 -Compress) -MaximumRedirection 0 -SkipHttpErrorCheck -TimeoutSec 25
    if ($response.StatusCode -notin 200, 202) {
        $requestId = $response.Headers['x-vercel-id'] -join ','
        throw "MCP $Method returned HTTP $($response.StatusCode), request $requestId."
    }
    if ($null -eq $Id) { return }

    $body = [string]$response.Content
    if ($body -match '(?m)^data:[ \t]*(\{[^\r\n]*\})') { $body = $Matches[1] }
    $message = ConvertFrom-Json -InputObject $body -AsHashtable -Depth 90
    if ($message.error -or $message.id -ne $Id -or -not $message.result) {
        throw "MCP $Method did not return a successful RPC result."
    }
    [pscustomobject]@{
        Result = $message.result
        RequestId = $response.Headers['x-vercel-id'] -join ','
        Session = $response.Headers['mcp-session-id'] -join ','
    }
}

if (-not [IO.File]::Exists($cache)) { throw 'This Windows account needs its Production MCP operator credential provisioned.' }
try {
    $bytes = [Security.Cryptography.ProtectedData]::Unprotect(
        [IO.File]::ReadAllBytes($cache), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser
    )
    $headers = @{
        Accept = 'application/json, text/event-stream'
        'x-api-secret' = [Text.Encoding]::UTF8.GetString($bytes)
    }
    $init = Invoke-McpRpc 'initialize' 1 @{
        protocolVersion = '2025-03-26'
        capabilities = @{}
        clientInfo = @{ name = 'vantage-production-operator'; version = '1' }
    }
    $headers['mcp-protocol-version'] = $init.Result.protocolVersion
    if ($init.Session) { $headers['mcp-session-id'] = $init.Session }
    Invoke-McpRpc 'notifications/initialized' $null @{}

    $tools = Invoke-McpRpc 'tools/list' 2 @{}
    if ('list_leads' -notin $tools.Result.tools.name) { throw 'MCP did not advertise list_leads.' }
    $call = Invoke-McpRpc 'tools/call' 3 @{ name = 'list_leads'; arguments = @{ kind = 'form'; limit = $Limit } }
    $payload = ConvertFrom-Json -InputObject $call.Result.content[0].text -AsHashtable -Depth 90
    if ($payload.output_coverage) { throw 'MCP trimmed the response. Retry with a smaller limit.' }
    if ($call.Result.isError -or -not $payload.ok -or -not $payload.data.ok -or $payload.data.data.results -isnot [array]) {
        throw "MCP list_leads failed. Upstream HTTP $($payload.status), request $($call.RequestId)."
    }
    [ordered]@{
        endpoint = $uri
        server = $init.Result.serverInfo.name
        upstreamStatus = $payload.status
        requestId = $call.RequestId
        leads = @($payload.data.data.results | Select-Object _id, ref_no, createdAt,
            source_company_label_snapshot, source_granularity_label_snapshot, source_company,
            pickup_city, pickup_state, delivery_city, delivery_state)
    } | ConvertTo-Json -Depth 12
} finally {
    if ($bytes) { [Array]::Clear($bytes) }
    Clear-Variable headers -ErrorAction SilentlyContinue
}
