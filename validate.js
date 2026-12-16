// Blunder – puzzle validation, shared by the admin page (browser) and check-puzzles.js (Node).
// validateAll(puzzles, rules, settings, { today, minDaysLeft }) → { errors, warnings, summary }
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BlunderValidate = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const DIFFICULTIES = ["Easy", "Medium", "Hard"];
  const REQUIRED = ["id", "number", "topic", "difficulty", "initialStatement", "steps", "errorStepNumber", "correction", "takeaway", "correctAnswer"];
  const OPTIONAL = ["goal", "rule", "notChoices"];
  const KNOWN = new Set(REQUIRED.concat(OPTIONAL));
  const STEP_KEYS = new Set(["stepNumber", "action", "resultingStatement", "isError"]);

  const isInt = n => Number.isInteger(n);
  const isText = s => typeof s === "string" && s.trim() !== "";
  function addDays(iso, n) { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); }
  function daysBetween(a, b) { const t = s => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); }; return Math.round((t(b) - t(a)) / 864e5); }
  function validDate(s) { return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && addDays(s, 0) === s; }

  function bracesOk(s) {
    let depth = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === "\\") { i++; continue; }
      if (c === "{") depth++; else if (c === "}" && --depth < 0) return false;
    }
    return depth === 0;
  }
  function texProblems(s) {
    const out = [];
    if (!bracesOk(s)) out.push("has unbalanced { }");
    const env = /\\begin\{(\w+)\}/.exec(s);
    if (env && !s.includes("\\end{" + env[1] + "}")) out.push("has \\begin{" + env[1] + "} without \\end{" + env[1] + "}");
    return out;
  }
  // Prose: maths in $…$ or $$…$$.
  function textProblems(s) {
    s = s.replace(/\\\$/g, "");   // \$ is a literal dollar sign
    const pieces = s.split(/(\$\$[\s\S]+?\$\$)/), out = [];
    pieces.forEach((piece, i) => {
      if (i % 2 === 1) { texProblems(piece.slice(2, -2)).forEach(p => out.push("maths " + p)); return; }
      const parts = piece.split("$");
      if (parts.length % 2 === 0) { out.push("has an unmatched $ sign"); return; }
      parts.forEach((part, j) => {
        if (j % 2 === 1) texProblems(part).forEach(p => out.push("maths " + p));
        else if (/\\[a-zA-Z]+/.test(part)) out.push("has LaTeX (" + part.match(/\\[a-zA-Z]+/)[0] + ") outside $…$");
      });
    });
    return out;
  }
  // Statements: LaTeX unless they contain $…$.
  function statementProblems(s) { return s.includes("$") ? textProblems(s) : texProblems(s); }

  // Problems with one puzzle, as plain sentences (no "puzzle #n" prefix).
  function validatePuzzle(p, rules) {
    const errors = [], warnings = [];
    if (!p || typeof p !== "object" || Array.isArray(p)) return { errors: ["is not a puzzle object { … }"], warnings };
    for (const f of REQUIRED) {
      const v = p[f];
      if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) errors.push("is missing '" + f + "'");
    }
    for (const k of Object.keys(p)) if (!KNOWN.has(k)) warnings.push("has an unknown field '" + k + "' (typo?)");
    if (p.id !== undefined && typeof p.id !== "string") errors.push("'id' must be text, like \"blunder_" + (p.number || 1) + "\"");
    if (p.number !== undefined && (!isInt(p.number) || p.number < 1)) errors.push("'number' must be a whole number 1 or more");
    if (p.difficulty !== undefined && !DIFFICULTIES.includes(p.difficulty)) errors.push("'difficulty' must be Easy, Medium or Hard");
    ["topic", "correction", "takeaway", "goal"].forEach(f => { if (p[f] !== undefined && typeof p[f] !== "string") errors.push("'" + f + "' must be text"); });

    const steps = Array.isArray(p.steps) ? p.steps : [];
    if (p.steps !== undefined && !Array.isArray(p.steps)) errors.push("'steps' must be a list [ … ]");
    else if (steps.length < 2) errors.push("needs at least 2 steps");
    const flagged = [];
    steps.forEach((s, i) => {
      const n = i + 1;
      if (!s || typeof s !== "object") { errors.push("step " + n + " is not an object"); return; }
      if (s.stepNumber !== n) errors.push("step " + n + " has stepNumber " + JSON.stringify(s.stepNumber) + " (steps must be numbered 1, 2, 3… in order)");
      if (!isText(s.action)) errors.push("step " + n + " has no action");
      else textProblems(s.action).forEach(x => errors.push("step " + n + " action " + x));
      if (!isText(s.resultingStatement)) errors.push("step " + n + " has no resultingStatement");
      else statementProblems(s.resultingStatement).forEach(x => errors.push("step " + n + " resultingStatement " + x));
      if (typeof s.isError !== "boolean") errors.push("step " + n + " isError must be true or false");
      else if (s.isError) flagged.push(n);
      for (const k of Object.keys(s)) if (!STEP_KEYS.has(k)) warnings.push("step " + n + " has an unknown field '" + k + "'");
    });
    if (steps.length) {
      if (flagged.length !== 1) errors.push("exactly one step must have isError: true (found " + flagged.length + ")");
      if (p.errorStepNumber !== undefined) {
        if (!isInt(p.errorStepNumber) || p.errorStepNumber < 1 || p.errorStepNumber > steps.length) errors.push("'errorStepNumber' must be a step number from 1 to " + steps.length);
        else if (flagged.length === 1 && flagged[0] !== p.errorStepNumber) errors.push("'errorStepNumber' is " + p.errorStepNumber + " but step " + flagged[0] + " is marked isError");
      }
    }
    if (isText(p.initialStatement)) statementProblems(p.initialStatement).forEach(x => errors.push("initialStatement " + x));
    if (isText(p.correctAnswer)) statementProblems(p.correctAnswer).forEach(x => errors.push("correctAnswer " + x));
    ["correction", "takeaway", "goal"].forEach(f => { if (isText(p[f])) textProblems(p[f]).forEach(x => errors.push(f + " " + x)); });

    if (p.rule !== undefined && p.rule !== "") {
      if (!rules.includes(p.rule)) errors.push("rule '" + p.rule + "' is not in the rules list (spelling must match exactly)");
      const nc = Array.isArray(p.notChoices) ? p.notChoices : [];
      nc.forEach(r => {
        if (!rules.includes(r)) errors.push("notChoices entry '" + r + "' is not in the rules list");
        if (r === p.rule) errors.push("notChoices must not contain the puzzle's own rule");
      });
      if (rules.length - 1 - nc.length < 3) errors.push("fewer than 3 other rules left for the bonus question's wrong answers");
    } else if (p.notChoices && p.notChoices.length) warnings.push("has notChoices but no rule, so they do nothing");
    if (p.notChoices !== undefined && !Array.isArray(p.notChoices)) errors.push("'notChoices' must be a list [ … ]");
    return { errors, warnings };
  }

  function validateAll(puzzles, rules, settings, opts) {
    opts = opts || {};
    const errors = [], warnings = [];
    if (!Array.isArray(puzzles)) return { errors: ["puzzles.json must be a list [ … ] of puzzles"], warnings, summary: null };
    if (!Array.isArray(rules) || rules.some(r => !isText(r))) errors.push("rules.json must be a list of rule names");
    else if (new Set(rules).size !== rules.length) errors.push("rules.json has duplicate rules");
    rules = Array.isArray(rules) ? rules : [];
    if (!settings || !validDate(settings.launchDate)) { errors.push("settings.json needs a valid launchDate (YYYY-MM-DD)"); settings = null; }

    const ids = new Map(), numbers = new Map();
    puzzles.forEach((p, i) => {
      const tag = "Puzzle #" + (p && isInt(p.number) ? p.number : "?(item " + (i + 1) + ")");
      const r = validatePuzzle(p, rules);
      r.errors.forEach(e => errors.push(tag + " " + e));
      r.warnings.forEach(w => warnings.push(tag + " " + w));
      if (!p || typeof p !== "object") return;
      if (typeof p.id === "string") { if (ids.has(p.id)) errors.push(tag + " has the same id as puzzle #" + ids.get(p.id) + " (" + p.id + ")"); else ids.set(p.id, p.number); }
      if (isInt(p.number)) { if (numbers.has(p.number)) errors.push(tag + ": two puzzles share number " + p.number); else numbers.set(p.number, p); }
    });

    let summary = null;
    const nums = [...numbers.keys()].sort((a, b) => a - b);
    if (settings && nums.length) {
      for (let n = 1; n < nums[nums.length - 1]; n++) if (!numbers.has(n)) warnings.push("No puzzle #" + n + ", so " + addDays(settings.launchDate, n - 1) + " has no daily puzzle");
      const first = addDays(settings.launchDate, nums[0] - 1), last = addDays(settings.launchDate, nums[nums.length - 1] - 1);
      const today = opts.today || null;
      const daysLeft = today ? daysBetween(today, last) : null;
      summary = { count: puzzles.length, first, last, daysLeft };
      if (opts.minDaysLeft && daysLeft !== null && daysLeft < opts.minDaysLeft) errors.push("Only " + daysLeft + " days of puzzles left after today (last: " + last + "). Add more puzzles.");
    }
    return { errors, warnings, summary };
  }

  return { DIFFICULTIES, REQUIRED, OPTIONAL, validatePuzzle, validateAll, addDays, daysBetween };
});
