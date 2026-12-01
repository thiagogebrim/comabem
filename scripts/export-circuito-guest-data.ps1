param([string]$Directory = 'dist/circuito-public')

$ErrorActionPreference = 'Stop'
$localConfig = npx.cmd --yes supabase status --workdir circuito --output json 2>$null | Out-String | ConvertFrom-Json
if ($localConfig.PUBLISHABLE_KEY -notlike 'sb_publishable_*') { throw 'Missing local publishable key' }
$headers = @{ apikey = $localConfig.PUBLISHABLE_KEY }

function Read-PublicCircuito([string]$Operation, [hashtable]$Arguments) {
  $payload = ConvertTo-Json -InputObject $Arguments -Compress -Depth 5
  Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:56321/rest/v1/rpc/circuito_$Operation" -Headers $headers -ContentType 'application/json' -Body $payload
}

$markets = [System.Collections.Generic.List[object]]::new()
$vendors = @{}
$offset = 0
do {
  $page = @(Read-PublicCircuito 'markets' @{ p_offset = $offset } | ForEach-Object { $_ } | Where-Object { $_ })
  foreach ($listing in $page) {
    $market = Read-PublicCircuito 'market' @{ p_id = $listing.id }
    if (-not $market) { continue }
    $market | Add-Member -NotePropertyName 'pin_lat' -NotePropertyValue $listing.pin_lat
    $market | Add-Member -NotePropertyName 'pin_lng' -NotePropertyValue $listing.pin_lng
    $markets.Add($market)
    foreach ($date in $market.dates) {
      foreach ($vendor in $date.lineup) {
        if (-not $vendors.ContainsKey($vendor.id)) {
          $vendors[$vendor.id] = Read-PublicCircuito 'vendor' @{ p_id = $vendor.id }
        }
      }
    }
  }
  $offset += 30
} while ($page.Count -eq 30)

$snapshot = ConvertTo-Json -Depth 30 -Compress -InputObject @{ markets = @($markets.ToArray()); vendors = $vendors }
if ($snapshot -match '"(?:phone|contact_phone|email|instagram|owner_id|decision_note|account_id)"\s*:') {
  throw 'The anonymous snapshot contains a private field.'
}
Set-Content -LiteralPath (Join-Path $Directory 'guest-preview.json') -Value $snapshot -Encoding utf8
Write-Output "Exported $($markets.Count) public markets and $($vendors.Count) public vendors."
