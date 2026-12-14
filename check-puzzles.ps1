# Checks puzzles.json before publishing. Usage: .\check-puzzles.ps1 [path] [-MinDaysLeft N]
# -MinDaysLeft N also fails when fewer than N days of puzzles remain after today.
param([string]$Path = (Join-Path $PSScriptRoot 'puzzles.json'), [int]$MinDaysLeft = 0)

$errors = New-Object System.Collections.Generic.List[string]
try {
    $puzzles = [IO.File]::ReadAllText($Path, [Text.Encoding]::UTF8) | ConvertFrom-Json
} catch {
    Write-Host "FAIL: $Path is not valid JSON: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}

$rulesPath = Join-Path (Split-Path $Path -Parent) 'rules.json'
try {
    $raw = [IO.File]::ReadAllText($rulesPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
    $rules = @($raw | ForEach-Object { $_ })   # PS 5.1 returns a JSON array as one object; unroll it
} catch {
    Write-Host "FAIL: $rulesPath is missing or not valid JSON" -ForegroundColor Red
    exit 1
}
if ($rules.Count -lt 4) { $errors.Add("rules.json needs at least 4 rules (the bonus question shows 4 choices)") }
if (($rules | Select-Object -Unique).Count -ne $rules.Count) { $errors.Add("rules.json has duplicate rules") }

# --- LaTeX sanity checks (the game renders math with KaTeX) ---
# Math fields (start, step result, fix) are pure LaTeX. Text fields (goal, action, why) put math inside $...$.
function Test-Braces([string]$s) {
    $depth = 0
    for ($i = 0; $i -lt $s.Length; $i++) {
        $c = $s[$i]
        if ($c -eq '\') { $i++; continue }          # skip escaped char like \{ or \\
        if ($c -eq '{') { $depth++ } elseif ($c -eq '}') { $depth--; if ($depth -lt 0) { return $false } }
    }
    return $depth -eq 0
}
function Test-Math([string]$tag, [string]$field, [string]$s) {
    if ($s -match '(?<!\\)\$') { $errors.Add("${tag}: '$field' is LaTeX and must not contain `$") }
    if (-not (Test-Braces $s)) { $errors.Add("${tag}: '$field' has unbalanced { } in: $s") }
    if ($s -match '\\begin\{(\w+)\}' -and $s -notmatch ('\\end\{' + $Matches[1] + '\}')) { $errors.Add("${tag}: '$field' has \begin{$($Matches[1])} without \end") }
}
function Test-Text([string]$tag, [string]$field, [string]$s) {
    $parts = $s -split '\$'
    if ($parts.Count % 2 -eq 0) { $errors.Add("${tag}: '$field' has an odd number of `$ signs: $s"); return }
    for ($i = 0; $i -lt $parts.Count; $i++) {
        if ($i % 2 -eq 1) { Test-Math $tag "$field (inline math)" $parts[$i] }
        elseif ($parts[$i] -match '\\[a-zA-Z]+') { $errors.Add("${tag}: '$field' has LaTeX '$($Matches[0])' outside `$...`$") }
    }
}

$required = 'id','date','topic','difficulty','goal','start','steps','bad','rule','why','fix'
$ids = @{}; $dates = @{}
foreach ($p in $puzzles) {
    $tag = "puzzle id=$($p.id)"
    foreach ($f in $required) {
        if ($null -eq $p.$f -or ($p.$f -is [string] -and $p.$f.Trim() -eq '')) { $errors.Add("${tag}: missing '$f'") }
    }
    if ($ids.ContainsKey("$($p.id)")) { $errors.Add("${tag}: duplicate id") } else { $ids["$($p.id)"] = 1 }
    if ($p.date -notmatch '^\d{4}-\d{2}-\d{2}$') { $errors.Add("${tag}: date '$($p.date)' is not YYYY-MM-DD") }
    elseif ($dates.ContainsKey($p.date)) { $errors.Add("${tag}: date $($p.date) already used by id=$($dates[$p.date])") }
    else { $dates[$p.date] = $p.id }
    if ($p.rule -and $rules -cnotcontains $p.rule) { $errors.Add("${tag}: rule '$($p.rule)' is not in rules.json (spelling must match exactly)") }
    foreach ($nc in @($p.notChoices | Where-Object { $_ })) {
        if ($rules -cnotcontains $nc) { $errors.Add("${tag}: notChoices entry '$nc' is not in rules.json") }
        if ($nc -ceq $p.rule) { $errors.Add("${tag}: notChoices must not contain the puzzle's own rule") }
    }
    if (($rules.Count - 1 - @($p.notChoices | Where-Object { $_ }).Count) -lt 3) { $errors.Add("${tag}: fewer than 3 rules left to use as wrong choices") }
    if ($p.difficulty -notin 1,2,3) { $errors.Add("${tag}: difficulty must be 1, 2 or 3") }
    $steps = @($p.steps)
    if ($steps.Count -lt 2) { $errors.Add("${tag}: needs at least 2 steps") }
    for ($i = 0; $i -lt $steps.Count; $i++) {
        if (-not $steps[$i].action) { $errors.Add("${tag}: step $($i+1) has no action") } else { Test-Text $tag "step $($i+1) action" $steps[$i].action }
        if (-not $steps[$i].result) { $errors.Add("${tag}: step $($i+1) has no result") } else { Test-Math $tag "step $($i+1) result" $steps[$i].result }
    }
    if ($p.start) { Test-Math $tag 'start' $p.start }
    if ($p.fix)   { Test-Math $tag 'fix' $p.fix }
    if ($p.goal)  { Test-Text $tag 'goal' $p.goal }
    if ($p.why)   { Test-Text $tag 'why' $p.why }
    # PowerShell 7 reads JSON whole numbers as [long], Windows PowerShell 5.1 as [int]: accept both.
    if (-not ($p.bad -is [int] -or $p.bad -is [long]) -or $p.bad -lt 0 -or $p.bad -ge $steps.Count) { $errors.Add("${tag}: 'bad' ($($p.bad)) must be a step index 0..$($steps.Count-1)") }
}

# Warn about gaps in the schedule (days with no puzzle).
$sorted = $dates.Keys | Sort-Object
$warnings = @()
for ($i = 1; $i -lt $sorted.Count; $i++) {
    $gap = ([datetime]$sorted[$i] - [datetime]$sorted[$i-1]).Days
    if ($gap -gt 1) { $warnings += "no puzzle between $($sorted[$i-1]) and $($sorted[$i])" }
}
$last = $sorted | Select-Object -Last 1
$daysLeft = ([datetime]$last - (Get-Date).Date).Days

if ($MinDaysLeft -gt 0 -and $daysLeft -lt $MinDaysLeft) { $errors.Add("only $daysLeft days of puzzles left after today (last: $last). Add more to puzzles.json.") }

foreach ($w in $warnings) { Write-Host "WARN: $w" -ForegroundColor Yellow }
if ($errors.Count) {
    $errors | ForEach-Object { Write-Host "FAIL: $_" -ForegroundColor Red }
    exit 1
}
Write-Host "OK: $($puzzles.Count) puzzles, scheduled $($sorted[0]) to $last ($daysLeft days of puzzles left after today)." -ForegroundColor Green
