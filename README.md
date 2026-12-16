# Blunder – the daily math mistake hunt

A daily maths puzzle. Each day shows a worked solution with one mistake: find the first wrong step in 3 tries. Some puzzles add a bonus question about which rule was broken.

- **Game:** `https://<you>.github.io/blunder/`
- **Admin:** `https://<you>.github.io/blunder/admin.html`

## Managing the site: the admin page

Open `admin.html` on the live site and click **Sign in**. It saves by committing to this GitHub repository, so you need a GitHub access token. You create it once; the sign-in box has step-by-step instructions:

- A **fine-grained token** for this repository only
- **Contents:** Read and write
- **Actions:** Read-only (to show deploy status)

| Tab | What you can do |
|---|---|
| Dashboard | Today's puzzle, how many days of puzzles are left, problems to fix, unpublished changes, last deploy |
| Puzzles | Add, edit (form or JSON), preview, test-play (**Try it**), duplicate, reorder (↑ ↓), delete, **Import JSON**, download |
| Rules | The list used by the bonus question; renaming updates every puzzle using it |
| Settings | Launch date (moves the whole schedule), an announcement shown above the game, GitHub sign-in |

Edits stay in your browser until you click **Publish**:
- Publishing makes one commit. **Check & deploy** then checks the puzzles and updates the site in about a minute.
- If the check fails, the live site stays as it was. The admin won't publish puzzles it knows are broken in the first place.
- Without signing in you can still browse, edit, test-play and download.

## Puzzle format

`puzzles.json` is a list of puzzles like this:

```json
{
  "id": "blunder_2",
  "number": 2,
  "topic": "Algebra - Quadratic Equations",
  "difficulty": "Easy",
  "initialStatement": "[(x - 2)(x + 5)] = [(x - 2)(3x - 1)]",
  "steps": [
    { "stepNumber": 1, "action": "Divide both sides by (x - 2)", "resultingStatement": "(x + 5) = (3x - 1)", "isError": true },
    { "stepNumber": 2, "action": "Rearrange", "resultingStatement": "6 = 2x", "isError": false },
    { "stepNumber": 3, "action": "Divide both sides by 2", "resultingStatement": "x = 3", "isError": false }
  ],
  "errorStepNumber": 1,
  "correction": "Bring everything to one side and take (x - 2) common…",
  "takeaway": "With variables, cancelling can lose a solution.",
  "correctAnswer": "x = 2, 3"
}
```

- **Schedule:** puzzle `number` N is played on *launch date + (N − 1) days*. The launch date is in `settings.json` and can be changed on the admin's Settings tab.
- **`difficulty`:** `Easy`, `Medium` or `Hard`.
- **The mistake:** exactly one step has `"isError": true`, and `errorStepNumber` must match it.
- **Optional fields:**
  - `goal`: a custom prompt.
  - `rule`: turns on the bonus question. It must match a line in `rules.json`.
  - `notChoices`: look-alike rules never offered as wrong answers.
- **Maths:**
  - `initialStatement`, `resultingStatement` and `correctAnswer` can be plain (`(x - 2)(x + 5) = 0`) or LaTeX (`\\frac{1}{2}`; backslashes are doubled in JSON).
  - In `action`, `correction`, `takeaway` and `goal`, put LaTeX inside `$…$`, or `$$…$$` for its own line. Write `\\$` for a plain dollar sign.

## Files

| File | What it is |
|---|---|
| `index.html`, `game.js` | The game |
| `admin.html`, `admin.js` | The admin page |
| `style.css` | Shared light theme |
| `render.js` | Shared maths rendering and schedule dates |
| `validate.js` | Puzzle checks, shared by the admin page and `check-puzzles.js` |
| `puzzles.json`, `rules.json`, `settings.json` | The content |
| `check-puzzles.js` | Validates everything; runs before every deploy |

Check locally (needs Node.js):

```powershell
node check-puzzles.js
```

Every Monday the **Puzzle supply reminder** workflow fails, and GitHub emails you, if fewer than 7 days of puzzles are left.

## Run locally

The pages load their JSON with `fetch`, so use a local server rather than double-clicking:

```powershell
py -m http.server 8765
```

Then visit http://localhost:8765 (game) or http://localhost:8765/admin.html (admin).
