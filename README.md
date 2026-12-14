# BLUNDER – the daily math mistake hunt

A daily retro-arcade math puzzle. Each day shows a worked solution with one illegal step: find it in 3 tries, then name the rule it broke for a bonus.

## Files

| File | What it is |
|---|---|
| `index.html` | Page layout and retro styling |
| `game.js` | Game logic: daily schedule, scoring, bonus round, stats, sharing |
| `puzzles.json` | The puzzles, one per date |
| `rules.json` | Rule names used for the bonus question |
| `check-puzzles.ps1` | Validates the puzzles (runs automatically before every deploy) |

## Adding puzzles

1. Add entries to `puzzles.json`, with the next `id` and the next free `date` (`YYYY-MM-DD`).
2. Math: `start`, step `result` and `fix` are LaTeX. `goal`, step `action` and `why` are text with math in `$…$`. Backslashes are doubled in JSON (`\\frac{1}{2}`).
3. `rule` must match a line in `rules.json` exactly. Optional `notChoices` lists look-alike rules to keep out of that puzzle's bonus question.
4. Check locally:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\check-puzzles.ps1
   ```
5. Commit and push. The **Check & deploy** workflow re-runs the checker and publishes to GitHub Pages; if the check fails, the live site is left unchanged.

Every Monday the **Puzzle supply reminder** workflow fails, and GitHub emails you, if fewer than 7 days of puzzles are left.

## Run locally

The page loads its JSON with `fetch`, so open it through a local server rather than double-clicking:

```powershell
py -m http.server 8765
```

Then visit http://localhost:8765.
