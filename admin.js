// Blunder admin. Edits puzzles.json, rules.json and settings.json, and publishes them
// to the site's GitHub repository as one commit (which triggers the normal check-and-deploy workflow).
// Without signing in it loads the live files read-only: you can still edit, try and download.
"use strict";
const $ = id => document.getElementById(id);
const { el, rich, statement, localDate, addDays, daysBetween } = Blunder;
const V = BlunderValidate;

const FILES = { puzzles: "puzzles.json", rules: "rules.json", settings: "settings.json" };
const KINDS = Object.keys(FILES);
const DRAFT_KEY = "blunder.admin.draft", CONF_KEY = "blunder.admin.conf", TOKEN_KEY = "blunder.admin.token", TRY_KEY = "blunder.admin.try";
const DEFAULT_SETTINGS = { launchDate: localDate(), announcement: "" };
const todayStr = localDate();

let data = { puzzles: [], rules: [], settings: { ...DEFAULT_SETTINGS } }; // working copy
let base = { puzzles: "", rules: "", settings: "" };   // files as loaded, serialised
let shas = {};                                         // GitHub blob shas of the loaded files
let gh = null;                                         // { owner, repo, branch, token } once signed in
let deploy = null, deployTimer = null;
let tab = "dash";

// ---------------------------------------------------------------- helpers
const clone = o => JSON.parse(JSON.stringify(o));
const byNum = (a, b) => (a.number || 0) - (b.number || 0);
const dateOf = p => Number.isInteger(p.number) && p.number > 0 ? addDays(data.settings.launchDate, p.number - 1) : null;
const fmtDate = iso => iso ? new Date(iso + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "—";
const maxNum = () => data.puzzles.reduce((m, p) => Math.max(m, Number.isInteger(p.number) ? p.number : 0), 0);
function btn(text, cls, onclick, title) { const b = el("button", "btn " + (cls || ""), text); if (onclick) b.onclick = onclick; if (title) b.title = title; return b; }
function setNumber(p, n) { if (p.id === "blunder_" + p.number || !p.id) p.id = "blunder_" + n; p.number = n; }

// Field order for saved files: your format first, optional extras after, anything unknown kept at the end.
const ORDER = ["id", "number", "topic", "difficulty", "initialStatement", "steps", "errorStepNumber", "correction", "takeaway", "correctAnswer", "goal", "rule", "notChoices"];
const STEP_ORDER = ["stepNumber", "action", "resultingStatement", "isError"];
function ordered(obj, keys) { const o = {}; keys.forEach(k => { if (obj[k] !== undefined) o[k] = obj[k]; }); Object.keys(obj).forEach(k => { if (!(k in o)) o[k] = obj[k]; }); return o; }
function tidyPuzzle(p) {
  const q = clone(p);
  if (Array.isArray(q.steps)) q.steps = q.steps.map(s => s && typeof s === "object" ? ordered(s, STEP_ORDER) : s);
  ["goal", "rule"].forEach(k => { if (q[k] === "" || q[k] === null) delete q[k]; });
  if (!q.rule || (Array.isArray(q.notChoices) && !q.notChoices.length)) delete q.notChoices;
  return ordered(q, ORDER);
}
function serialize(kind) {
  if (kind === "puzzles") return JSON.stringify(data.puzzles.slice().sort(byNum).map(tidyPuzzle), null, 2) + "\n";
  if (kind === "rules") return JSON.stringify(data.rules, null, 2) + "\n";
  return JSON.stringify(ordered(data.settings, ["launchDate", "announcement"]), null, 2) + "\n";
}
// Fill in what can be worked out: step numbers, isError <-> errorStepNumber, id from number.
function normalize(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return p;
  p = clone(p);
  if (Array.isArray(p.steps)) {
    p.steps.forEach((s, i) => { if (s && typeof s === "object" && s.stepNumber === undefined) s.stepNumber = i + 1; });
    const flagged = p.steps.map((s, i) => s && s.isError === true ? i + 1 : 0).filter(Boolean);
    if (p.errorStepNumber === undefined && flagged.length === 1) p.errorStepNumber = flagged[0];
    if (Number.isInteger(p.errorStepNumber) && p.steps.every(s => s && s.isError === undefined)) p.steps.forEach((s, i) => { s.isError = i + 1 === p.errorStepNumber; });
  }
  if (typeof p.number === "string" && /^\d+$/.test(p.number)) p.number = +p.number;
  if (!p.id && Number.isInteger(p.number)) p.id = "blunder_" + p.number;
  return p;
}
function validation() { return V.validateAll(data.puzzles, data.rules, data.settings, { today: todayStr }); }
function puzzleIssues(p) {
  const r = V.validatePuzzle(p, data.rules);
  const clash = data.puzzles.find(q => q !== p && q.number === p.number);
  if (clash) r.errors.push("number " + p.number + " is also used by \"" + clash.topic + "\"");
  const idClash = data.puzzles.find(q => q !== p && q.id === p.id);
  if (idClash) r.errors.push("id " + p.id + " is also used by puzzle #" + idClash.number);
  return r;
}

// What changed compared with the loaded files, in words.
function changes() {
  const out = [];
  let old = []; try { old = JSON.parse(base.puzzles || "[]"); } catch (e) {}
  const oldBy = new Map(old.map(p => [p.id, p])), nowBy = new Map(data.puzzles.map(p => [p.id, p]));
  const added = [], removed = [], edited = [], moved = [];
  data.puzzles.forEach(p => {
    const o = oldBy.get(p.id);
    if (!o) added.push(p);
    else if (JSON.stringify(tidyPuzzle(o)) !== JSON.stringify(tidyPuzzle(p))) {
      const a = tidyPuzzle(o), b = tidyPuzzle(p); const onlyNum = (delete a.number, delete b.number, delete a.id, delete b.id, JSON.stringify(a) === JSON.stringify(b));
      (onlyNum ? moved : edited).push(p);
    }
  });
  old.forEach(o => { if (!nowBy.has(o.id)) removed.push(o); });
  const list = a => a.sort(byNum).map(p => "#" + p.number).join(", ");
  if (added.length) out.push("Added " + added.length + " puzzle" + (added.length > 1 ? "s" : "") + " (" + list(added) + ")");
  if (edited.length) out.push("Edited " + list(edited));
  if (moved.length) out.push("Renumbered " + list(moved));
  if (removed.length) out.push("Deleted " + removed.length + " puzzle" + (removed.length > 1 ? "s" : "") + " (" + list(removed) + ")");
  if (serialize("rules") !== base.rules) out.push("Changed the rules list");
  if (serialize("settings") !== base.settings) out.push("Changed settings");
  if (!out.length && serialize("puzzles") !== base.puzzles) out.push("Tidied puzzles.json");
  return out;
}
const dirtyKinds = () => KINDS.filter(k => serialize(k) !== base[k]);

// ---------------------------------------------------------------- storage (draft + sign-in)
function saveDraft() {
  try {
    if (dirtyKinds().length) localStorage.setItem(DRAFT_KEY, JSON.stringify({ base, data, at: Date.now() }));
    else localStorage.removeItem(DRAFT_KEY);
  } catch (e) {}
}
function changed() { saveDraft(); renderAll(); }
function readConf() { try { return JSON.parse(localStorage.getItem(CONF_KEY)) || {}; } catch (e) { return {}; } }
function guessRepo() {
  const c = readConf(); if (c.repo) return c.repo;
  const h = location.hostname.match(/^([^.]+)\.github\.io$/);
  if (h) { const seg = location.pathname.split("/").filter(Boolean)[0]; return h[1] + "/" + (seg && !seg.includes(".") ? seg : h[1] + ".github.io"); }
  return "mananoswal/blunder";
}

// ---------------------------------------------------------------- GitHub
async function api(path, opts) {
  opts = opts || {};
  const headers = { Accept: "application/vnd.github+json", Authorization: "Bearer " + gh.token, "X-GitHub-Api-Version": "2022-11-28" };
  if (opts.body) headers["Content-Type"] = "application/json";
  const r = await fetch("https://api.github.com" + path, { method: opts.method || "GET", headers, body: opts.body ? JSON.stringify(opts.body) : undefined, cache: "no-store" });
  if (!r.ok) { let m = ""; try { m = (await r.json()).message; } catch (e) {} const err = new Error(m || r.statusText || "HTTP " + r.status); err.status = r.status; throw err; }
  return r.status === 204 ? null : r.json();
}
const repoPath = () => "/repos/" + gh.owner + "/" + gh.repo;
const b64decode = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, "")), c => c.charCodeAt(0)));
async function ghFile(kind) {
  try {
    const f = await api(repoPath() + "/contents/" + FILES[kind] + "?ref=" + encodeURIComponent(gh.branch));
    return { text: b64decode(f.content), sha: f.sha };
  } catch (e) { if (e.status === 404) return { text: null, sha: null }; throw e; }
}
async function loadFromGitHub() {
  const files = await Promise.all(KINDS.map(ghFile));
  const loaded = {};
  KINDS.forEach((k, i) => { shas[k] = files[i].sha; loaded[k] = files[i].text; });
  return loaded;
}
async function loadFromSite() {
  const loaded = {};
  await Promise.all(KINDS.map(async k => { const r = await fetch(FILES[k], { cache: "no-store" }); loaded[k] = r.ok ? await r.text() : null; }));
  return loaded;
}
// Adopt freshly loaded files as the base. keepWork: keep current edits on top of them.
function adopt(loaded, keepWork) {
  const parsed = {};
  for (const k of KINDS) {
    try { parsed[k] = loaded[k] == null ? null : JSON.parse(loaded[k].replace(/^﻿/, "")); }
    catch (e) { throw new Error(FILES[k] + " is not valid JSON: " + e.message); }
  }
  const fresh = { puzzles: parsed.puzzles || [], rules: parsed.rules || [], settings: Object.assign({ ...DEFAULT_SETTINGS }, parsed.settings || {}) };
  // Base = what the files are now, serialised the way we write them, so only real edits count as changes.
  const keep = data; data = fresh;
  KINDS.forEach(k => { base[k] = loaded[k] == null ? "" : serialize(k); });
  if (keepWork) data = keep;
}

async function signIn(repo, branch, token, remember) {
  const [owner, name] = repo.split("/").map(s => s && s.trim());
  if (!owner || !name) throw new Error("Write the repository as owner/name, e.g. mananoswal/blunder.");
  if (!token) throw new Error("Paste your access token.");
  const prev = gh;
  gh = { owner, repo: name, branch: branch || "main", token };
  try {
    const info = await api(repoPath());
    if (!info.permissions || !info.permissions.push) throw new Error("This token can read the repository but not change it. Give it Contents: Read and write.");
    const hadWork = dirtyKinds().length > 0;
    const loaded = await loadFromGitHub();
    adopt(loaded, hadWork);
  } catch (e) {
    gh = prev;
    if (e.status === 401) throw new Error("GitHub didn't accept that token. Check it was copied in full and hasn't expired.");
    if (e.status === 404) throw new Error("Repository not found, or the token doesn't include it. Check the name and the token's repository access.");
    throw e;
  }
  localStorage.setItem(CONF_KEY, JSON.stringify({ repo: owner + "/" + name, branch: gh.branch }));
  (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
  (remember ? sessionStorage : localStorage).removeItem(TOKEN_KEY);
  saveDraft();
  refreshDeploy();
}
function signOut() {
  localStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(TOKEN_KEY);
  gh = null; deploy = null; clearInterval(deployTimer);
  renderAll();
}

async function refreshDeploy() {
  if (!gh) return;
  try {
    const r = await api(repoPath() + "/actions/workflows/deploy.yml/runs?per_page=1&branch=" + encodeURIComponent(gh.branch));
    const run = r.workflow_runs && r.workflow_runs[0];
    deploy = run ? { status: run.status, conclusion: run.conclusion, url: run.html_url, at: run.created_at, sha: run.head_sha, msg: run.display_title } : { none: true };
  } catch (e) { deploy = { error: e.status === 403 ? "Give the token Actions: Read-only to see deploy status here." : "Couldn't read deploy status (" + e.message + ")." }; }
  renderTop(); if (tab === "dash") renderDash();
  return deploy;
}
function watchDeploy(sha) {
  clearInterval(deployTimer);
  const t0 = Date.now();
  deployTimer = setInterval(async () => {
    const d = await refreshDeploy();
    const done = d && d.sha === sha && d.status === "completed";
    if (done || Date.now() - t0 > 6 * 60 * 1000) clearInterval(deployTimer);
  }, 8000);
}

async function publish(message, log) {
  const kinds = dirtyKinds();
  if (!kinds.length) return;
  log("Checking nobody else changed the files…");
  for (const k of kinds) {
    const now = await ghFile(k);
    if ((now.sha || null) !== (shas[k] || null)) throw new Error(FILES[k] + " was changed on GitHub since you loaded it. Your edits are kept: reload the page to load the newer version, then redo or re-import your changes.");
  }
  log("Creating the commit…");
  const ref = await api(repoPath() + "/git/ref/heads/" + encodeURIComponent(gh.branch));
  const head = ref.object.sha;
  const commit = await api(repoPath() + "/git/commits/" + head);
  const tree = await api(repoPath() + "/git/trees", { method: "POST", body: { base_tree: commit.tree.sha, tree: kinds.map(k => ({ path: FILES[k], mode: "100644", type: "blob", content: serialize(k) })) } });
  const made = await api(repoPath() + "/git/commits", { method: "POST", body: { message, tree: tree.sha, parents: [head] } });
  await api(repoPath() + "/git/refs/heads/" + encodeURIComponent(gh.branch), { method: "PATCH", body: { sha: made.sha } });
  log("Saved to GitHub. Refreshing…");
  const loaded = await loadFromGitHub();
  adopt(loaded, false);
  saveDraft();
  watchDeploy(made.sha);
  return made;
}

// ---------------------------------------------------------------- generic dialog
function ask(title, body, buttons) {
  return new Promise(res => {
    const d = $("askDlg");
    $("askTitle").textContent = title;
    const b = $("askBody"); b.innerHTML = "";
    (Array.isArray(body) ? body : [body]).forEach(x => b.appendChild(typeof x === "string" ? el("p", "", x) : x));
    const row = $("askBtns"); row.innerHTML = "";
    buttons.forEach(([label, value, cls]) => row.appendChild(btn(label, cls, () => { d.close(); res(value); })));
    // A close event from the previous ask() can arrive after this one has opened: ignore it.
    d.onclose = () => { if (!d.open) res(null); };
    d.showModal();
  });
}

// ---------------------------------------------------------------- rendering
function renderAll() { renderTop(); renderBanners(); ({ dash: renderDash, puzzles: renderPuzzles, rules: renderRules, settings: renderSettings })[tab](); }

function renderTop() {
  const c = $("conn"); c.innerHTML = "";
  if (gh) { c.appendChild(el("span", "dot on")); c.appendChild(document.createTextNode("Signed in · " + gh.owner + "/" + gh.repo + " (" + gh.branch + ")")); }
  else { c.appendChild(el("span", "dot off")); c.appendChild(document.createTextNode("Not signed in · viewing the live files")); }
  $("signinBtn").textContent = gh ? "Sign out" : "Sign in";
  const ch = changes();
  $("dirty").textContent = ch.length ? ch.length + " unpublished change" + (ch.length > 1 ? "s" : "") : "";
  $("dirty").title = ch.join("\n");
  $("discardBtn").hidden = !ch.length;
  $("publishBtn").disabled = !dirtyKinds().length;
}

function renderBanners() {
  const b = $("banners"); b.innerHTML = "";
  const add = (cls, text, ...nodes) => { const d = el("div", "banner " + cls, text); nodes.forEach(n => d.appendChild(n)); b.appendChild(d); };
  if (!gh) add("info", "You can browse and edit, but sign in to publish changes to the site.", btn("Sign in", "small primary", openSignIn));
  const v = validation();
  if (v.errors.length) add("bad", v.errors.length + " problem" + (v.errors.length > 1 ? "s" : "") + " must be fixed before publishing. See the Dashboard.");
}

function tile(label, big, sub, cls) { const t = el("div", "tile " + (cls || "")); t.appendChild(el("div", "lbl", label)); t.appendChild(el("div", "big", big)); if (sub) { const s = el("div", "sub"); if (typeof sub === "string") s.textContent = sub; else s.appendChild(sub); t.appendChild(s); } return t; }

function renderDash() {
  const s = $("tab-dash"); s.innerHTML = "";
  const v = validation(), tp = data.puzzles.find(p => dateOf(p) === todayStr);
  const g = el("div", "grid4");
  g.appendChild(tile("Today · " + fmtDate(todayStr), tp ? "#" + tp.number : "None", tp ? tp.topic + " · " + tp.difficulty : "No puzzle is scheduled today", tp ? "" : "bad"));
  const left = v.summary ? v.summary.daysLeft : null;
  g.appendChild(tile("Puzzles left after today", left === null ? "0" : Math.max(0, left), v.summary ? "Last one: " + fmtDate(v.summary.last) : "No puzzles yet", left === null || left < 3 ? "bad" : left < 7 ? "warn" : "good"));
  g.appendChild(tile("Total puzzles", data.puzzles.length, "Launched " + fmtDate(data.settings.launchDate)));
  let dep;
  if (!gh) dep = tile("Last deploy", "—", "Sign in to see it");
  else if (!deploy) dep = tile("Last deploy", "…", "Checking");
  else if (deploy.error) dep = tile("Last deploy", "?", deploy.error, "warn");
  else if (deploy.none) dep = tile("Last deploy", "None yet", "");
  else {
    const running = deploy.status !== "completed", ok = deploy.conclusion === "success";
    const a = el("a", "", running ? "Publishing now… (view)" : ok ? "Live · " + new Date(deploy.at).toLocaleString() : "Failed: view the log"); a.href = deploy.url; a.target = "_blank"; a.rel = "noopener";
    dep = tile("Last deploy", running ? "Running" : ok ? "Success" : "Failed", a, running ? "warn" : ok ? "good" : "bad");
  }
  g.appendChild(dep);
  s.appendChild(g);

  const box = el("div", "panelbox");
  box.appendChild(el("h2", "", v.errors.length || v.warnings.length ? "Problems" : "Checks"));
  if (!v.errors.length && !v.warnings.length) box.appendChild(el("p", "muted", "Everything checks out: all puzzles are valid and the schedule has no gaps."));
  else {
    const ul = el("ul", "issues");
    v.errors.forEach(e => ul.appendChild(el("li", "e", e)));
    v.warnings.forEach(w => ul.appendChild(el("li", "w", w)));
    box.appendChild(ul);
    box.appendChild(el("p", "hint", "Red problems block publishing. Amber ones are warnings."));
  }
  s.appendChild(box);

  const ch = changes();
  const cb = el("div", "panelbox");
  cb.appendChild(el("h2", "", "Unpublished changes"));
  if (!ch.length) cb.appendChild(el("p", "muted", "None. The admin matches what's on " + (gh ? "GitHub" : "the live site") + "."));
  else { const ul = el("ul", "issues"); ch.forEach(c => ul.appendChild(el("li", "", c))); cb.appendChild(ul); cb.appendChild(el("p", "hint", "Your edits are kept in this browser until you publish or discard them.")); }
  s.appendChild(cb);

  const up = data.puzzles.filter(p => dateOf(p) >= todayStr).sort(byNum).slice(0, 7);
  const nb = el("div", "panelbox"); nb.appendChild(el("h2", "", "Coming up"));
  if (!up.length) nb.appendChild(el("p", "muted", "Nothing scheduled. Add puzzles on the Puzzles tab."));
  up.forEach(p => { const d = el("div", "", fmtDate(dateOf(p)) + " · #" + p.number + " · " + (p.topic || "(no topic)")); d.style.margin = "3px 0"; nb.appendChild(d); });
  s.appendChild(nb);

  const links = el("p", "hint");
  const site = gh ? "https://" + gh.owner + ".github.io/" + gh.repo + "/" : "./";
  const a = el("a", "", "Open the live game ↗"); a.href = site; a.target = "_blank"; a.rel = "noopener"; links.appendChild(a);
  s.appendChild(links);
}

function renderPuzzles() {
  const q = $("search").value.trim().toLowerCase(), f = $("filter").value;
  const wrap = $("ptable"); wrap.innerHTML = "";
  let list = data.puzzles.slice().sort(byNum);
  if (q) list = list.filter(p => JSON.stringify(p).toLowerCase().includes(q) || String(p.number) === q);
  if (f === "upcoming") list = list.filter(p => dateOf(p) >= todayStr);
  if (f === "past") list = list.filter(p => dateOf(p) < todayStr);
  if (f === "issues") list = list.filter(p => { const r = puzzleIssues(p); return r.errors.length || r.warnings.length; });
  if (!data.puzzles.length) { wrap.appendChild(el("p", "muted", "No puzzles yet. Click New puzzle or Import JSON.")); return; }
  if (!list.length) { wrap.appendChild(el("p", "muted", "No puzzles match.")); return; }
  const sorted = data.puzzles.slice().sort(byNum);
  const t = el("table"), head = el("tr");
  ["#", "Date", "Topic", "Difficulty", "Steps", "Status", ""].forEach(h => head.appendChild(el("th", "", h)));
  t.appendChild(head);
  list.forEach(p => {
    const d = dateOf(p), tr = el("tr", d === todayStr ? "today" : "");
    const r = puzzleIssues(p);
    tr.appendChild(el("td", "", "#" + p.number));
    tr.appendChild(el("td", "", fmtDate(d)));
    const tdT = el("td", "", p.topic || "(no topic)"); if (p.rule) { tdT.appendChild(document.createTextNode(" ")); tdT.appendChild(el("span", "pill", "bonus")); } tr.appendChild(tdT);
    tr.appendChild(el("td", "", p.difficulty || "—"));
    tr.appendChild(el("td", "", Array.isArray(p.steps) ? String(p.steps.length) : "—"));
    const st = el("td");
    st.appendChild(el("span", "pill " + (d === todayStr ? "today" : d > todayStr ? "upcoming" : ""), d === todayStr ? "Today" : d > todayStr ? "Upcoming" : "Past"));
    if (r.errors.length) { st.appendChild(document.createTextNode(" ")); st.appendChild(el("span", "pill err", r.errors.length + " problem" + (r.errors.length > 1 ? "s" : ""))).title = r.errors.join("\n"); }
    else if (r.warnings.length) { st.appendChild(document.createTextNode(" ")); st.appendChild(el("span", "pill wrn", "warning")).title = r.warnings.join("\n"); }
    tr.appendChild(st);
    const acts = el("td", "acts");
    const i = sorted.indexOf(p);
    acts.appendChild(btn("Edit", "", () => openEditor(p)));
    acts.appendChild(btn("↑", "ghost", () => swap(p, sorted[i - 1]), "Move one day earlier")).disabled = i === 0;
    acts.appendChild(btn("↓", "ghost", () => swap(p, sorted[i + 1]), "Move one day later")).disabled = i === sorted.length - 1;
    acts.appendChild(btn("Copy", "ghost", () => duplicate(p), "Duplicate as a new puzzle at the end"));
    acts.appendChild(btn("Delete", "ghost danger", () => removePuzzle(p)));
    tr.appendChild(acts);
    t.appendChild(tr);
  });
  wrap.appendChild(t);
}

async function confirmPastChange(puzzles, what) {
  const past = puzzles.filter(p => p && dateOf(p) <= todayStr);
  if (!past.length) return true;
  return await ask("Change a puzzle that has already been played?", [
    "This " + what + " affects puzzle " + past.map(p => "#" + p.number).join(", ") + (past.length > 1 ? ", which are today's or past puzzles." : ", which is today's or a past puzzle.") + " Players' history and shared results refer to these numbers."
  ], [["Go ahead", true, "primary"], ["Cancel", false, "ghost"]]);
}
async function swap(a, b) {
  if (!a || !b) return;
  if (!(await confirmPastChange([a, b], "move"))) return;
  const na = a.number, nb = b.number;
  setNumber(a, -1); setNumber(b, na); setNumber(a, nb);
  changed();
}
function duplicate(p) {
  const c = clone(p); const n = maxNum() + 1; c.id = "blunder_" + n; c.number = n;
  if (data.puzzles.some(q => q.id === c.id)) c.id += "_" + Date.now().toString(36);
  data.puzzles.push(c); changed(); openEditor(c);
}
async function removePuzzle(p) {
  const later = data.puzzles.filter(q => q.number > p.number);
  const choice = await ask("Delete puzzle #" + p.number + "?", [
    "\"" + (p.topic || "untitled") + "\", scheduled for " + fmtDate(dateOf(p)) + ".",
    later.length ? "There are " + later.length + " puzzles after it. Move them each one day earlier so there's no gap, or leave " + fmtDate(dateOf(p)) + " without a puzzle?" : ""
  ].filter(Boolean), later.length
    ? [["Delete and close the gap", "shift", "danger"], ["Delete and leave the day empty", "gap", "ghost danger"], ["Cancel", null, "ghost"]]
    : [["Delete", "gap", "danger"], ["Cancel", null, "ghost"]]);
  if (!choice) return;
  if (!(await confirmPastChange(choice === "shift" ? [p, ...later] : [p], "deletion"))) return;
  data.puzzles = data.puzzles.filter(q => q !== p);
  if (choice === "shift") later.sort(byNum).forEach(q => setNumber(q, q.number - 1));
  changed();
}

function renderRules() {
  const s = $("tab-rules"); s.innerHTML = "";
  const box = el("div", "panelbox");
  box.appendChild(el("h2", "", "Rules for the bonus question"));
  box.appendChild(el("p", "muted", "A puzzle with a rule asks players which rule was broken, choosing from that rule and three others from this list. Renaming a rule updates every puzzle that uses it."));
  const used = r => data.puzzles.filter(p => p.rule === r).length;
  data.rules.forEach((r, i) => {
    const row = el("div", "rulerow");
    const inp = el("input"); inp.type = "text"; inp.value = r;
    inp.onchange = () => {
      const nv = inp.value.trim();
      if (!nv) { inp.value = r; return; }
      if (nv !== r && data.rules.includes(nv)) { alert("That rule already exists."); inp.value = r; return; }
      data.rules[i] = nv;
      data.puzzles.forEach(p => { if (p.rule === r) p.rule = nv; if (Array.isArray(p.notChoices)) p.notChoices = p.notChoices.map(x => x === r ? nv : x); });
      changed();
    };
    row.appendChild(inp);
    const n = used(r); row.appendChild(el("span", "cnt", n ? "used by " + n : "unused"));
    const del = btn("Remove", "small ghost danger", () => {
      data.rules.splice(i, 1);
      data.puzzles.forEach(p => { if (Array.isArray(p.notChoices)) p.notChoices = p.notChoices.filter(x => x !== r); });
      changed();
    }, n ? "Used by " + n + " puzzle(s): change those puzzles first" : "");
    del.disabled = n > 0; row.appendChild(del);
    box.appendChild(row);
  });
  const add = el("div", "rulerow"); const ni = el("input"); ni.type = "text"; ni.placeholder = "New rule, e.g. Forgot to distribute a minus sign";
  const addIt = () => { const v = ni.value.trim(); if (!v) return; if (data.rules.includes(v)) { alert("That rule already exists."); return; } data.rules.push(v); changed(); };
  ni.onkeydown = e => { if (e.key === "Enter") addIt(); };
  add.appendChild(ni); add.appendChild(btn("Add rule", "small primary", addIt));
  box.appendChild(add);
  if (data.rules.length < 4) box.appendChild(el("p", "msg", "The bonus question needs at least 4 rules."));
  s.appendChild(box);
}

function renderSettings() {
  const s = $("tab-settings"); s.innerHTML = "";
  const box = el("div", "panelbox");
  box.appendChild(el("h2", "", "Schedule"));
  const f = el("div", "field"); f.appendChild(el("label", "", "Launch date (puzzle #1's day)"));
  const di = el("input"); di.type = "date"; di.value = data.settings.launchDate; di.style.maxWidth = "220px";
  di.onchange = async () => {
    if (!di.value || di.value === data.settings.launchDate) return;
    const shift = daysBetween(data.settings.launchDate, di.value);
    const ok = await ask("Move every puzzle's date?", ["Every puzzle moves " + Math.abs(shift) + " day" + (Math.abs(shift) === 1 ? "" : "s") + (shift > 0 ? " later" : " earlier") + ". Today's puzzle would become #" + (daysBetween(di.value, todayStr) + 1) + "."], [["Change it", true, "primary"], ["Cancel", false, "ghost"]]);
    if (ok) { data.settings.launchDate = di.value; changed(); } else di.value = data.settings.launchDate;
  };
  f.appendChild(di);
  f.appendChild(el("p", "hint", "Puzzle number N is played on launch date + (N − 1) days. To reschedule one puzzle, change its number or use ↑ ↓ on the Puzzles tab."));
  box.appendChild(f);
  s.appendChild(box);

  const nb = el("div", "panelbox");
  nb.appendChild(el("h2", "", "Announcement"));
  nb.appendChild(el("p", "muted", "Optional message shown above the game, e.g. \"New puzzles every day this month!\". Leave empty for none. Maths in $…$ works here too."));
  const ta = el("textarea"); ta.rows = 3; ta.value = data.settings.announcement || "";
  const pv = el("div", "notice"); const upd = () => { rich(pv, ta.value); pv.hidden = !ta.value.trim(); };
  ta.oninput = () => { data.settings.announcement = ta.value; upd(); saveDraft(); renderTop(); };
  nb.appendChild(ta); nb.appendChild(el("p", "hint", "Preview:")); nb.appendChild(pv); upd();
  s.appendChild(nb);

  const cb = el("div", "panelbox");
  cb.appendChild(el("h2", "", "GitHub connection"));
  if (gh) {
    cb.appendChild(el("p", "", "Signed in to " + gh.owner + "/" + gh.repo + ", branch " + gh.branch + "."));
    cb.appendChild(btn("Sign out and forget the token", "danger", signOut));
  } else { cb.appendChild(el("p", "muted", "Not signed in.")); cb.appendChild(btn("Sign in", "primary", openSignIn)); }
  s.appendChild(cb);
}

// ---------------------------------------------------------------- editor
let ed = null; // { target: puzzle in data or null for new, p: working copy, view: "form"|"json" }

function blankPuzzle() {
  const n = maxNum() + 1;
  return { id: "blunder_" + n, number: n, topic: "", difficulty: "Easy", initialStatement: "",
    steps: [1, 2, 3].map(i => ({ stepNumber: i, action: "", resultingStatement: "", isError: i === 1 })),
    errorStepNumber: 1, correction: "", takeaway: "", correctAnswer: "" };
}
function openEditor(p) {
  ed = { target: p || null, p: p ? clone(p) : blankPuzzle(), view: "form" };
  $("edDelete").hidden = !p;
  renderEditor(); $("editDlg").showModal();
}
function edChanged() { renderPreview(); }
function renumberSteps() { ed.p.steps.forEach((s, i) => s.stepNumber = i + 1); const k = ed.p.steps.findIndex(s => s.isError); ed.p.errorStepNumber = k >= 0 ? k + 1 : undefined; }

function field(label, input, hint) { const f = el("div", "field"); const l = el("label", "", label); f.appendChild(l); f.appendChild(input); if (hint) f.appendChild(el("div", "hint", hint)); return f; }
function textInput(obj, key, opts) {
  opts = opts || {};
  const i = el(opts.multi ? "textarea" : "input"); if (!opts.multi) i.type = opts.type || "text"; else i.rows = opts.rows || 3;
  i.value = obj[key] == null ? "" : obj[key]; if (opts.placeholder) i.placeholder = opts.placeholder;
  i.oninput = () => { obj[key] = opts.type === "number" ? (i.value === "" ? undefined : Number(i.value)) : i.value; if (opts.after) opts.after(); edChanged(); };
  return i;
}

function renderEditor() {
  const p = ed.p;
  $("edTitle").textContent = ed.target ? "Edit puzzle #" + ed.target.number : "New puzzle";
  $("edFormTab").className = "btn small" + (ed.view === "form" ? "" : " ghost");
  $("edJsonTab").className = "btn small" + (ed.view === "json" ? "" : " ghost");
  const L = $("edLeft"); L.innerHTML = "";
  if (ed.view === "json") {
    const ta = el("textarea", "code"); ta.value = JSON.stringify(tidyPuzzle(p), null, 2); ta.spellcheck = false;
    const err = el("p", "msg"); err.style.textAlign = "left";
    ta.oninput = () => { try { ed.p = normalize(JSON.parse(ta.value)); err.textContent = ""; edChanged(); } catch (e) { err.textContent = "Not valid JSON yet: " + e.message; } };
    L.appendChild(el("p", "hint", "Edit or paste the puzzle in your JSON format. Changes apply as you type; switch back to Form at any time."));
    L.appendChild(ta); L.appendChild(err);
    renderPreview(); return;
  }
  if (!Array.isArray(p.steps)) p.steps = [];
  const two = el("div", "two");
  const num = textInput(p, "number", { type: "number", after: () => { if (Number.isInteger(p.number) && (/^blunder_\d+$/.test(p.id || "") || !p.id)) { p.id = "blunder_" + p.number; idI.value = p.id; } } });
  num.min = 1;
  two.appendChild(field("Number", num, "Sets the day it's played."));
  const idI = textInput(p, "id"); two.appendChild(field("ID", idI, "Usually blunder_<number>."));
  L.appendChild(two);
  const two2 = el("div", "two");
  two2.appendChild(field("Topic", textInput(p, "topic", { placeholder: "Algebra - Quadratic Equations" })));
  const dsel = el("select"); V.DIFFICULTIES.forEach(d => { const o = el("option", "", d); o.value = d; dsel.appendChild(o); });
  dsel.value = p.difficulty; dsel.onchange = () => { p.difficulty = dsel.value; edChanged(); };
  two2.appendChild(field("Difficulty", dsel));
  L.appendChild(two2);
  L.appendChild(field("Prompt (optional)", textInput(p, "goal", { placeholder: "Find the first step where the working goes wrong." }), "Leave empty for the standard prompt."));
  L.appendChild(field("Initial statement", textInput(p, "initialStatement", { placeholder: "[(x - 2)(x + 5)] = [(x - 2)(3x - 1)]" }), "Plain text like (x - 2)(x + 5) = 0 or LaTeX like \\frac{1}{2} both work."));

  L.appendChild(el("span", "lab", "Steps (choose the one with the mistake)"));
  p.steps.forEach((s, i) => {
    const r = el("div", "steprow" + (s.isError ? " err" : ""));
    const hd = el("div", "hd"); hd.appendChild(el("span", "", "Step " + (i + 1)));
    const lab = el("label"); const rb = el("input"); rb.type = "radio"; rb.name = "errStep"; rb.checked = !!s.isError;
    rb.onchange = () => { p.steps.forEach((x, j) => x.isError = j === i); renumberSteps(); renderEditor(); };
    lab.appendChild(rb); lab.appendChild(document.createTextNode("This is the mistake")); hd.appendChild(lab);
    hd.appendChild(el("span", "grow"));
    const up = btn("↑", "small ghost", () => { [p.steps[i - 1], p.steps[i]] = [p.steps[i], p.steps[i - 1]]; renumberSteps(); renderEditor(); }, "Move up"); up.disabled = i === 0; hd.appendChild(up);
    const dn = btn("↓", "small ghost", () => { [p.steps[i + 1], p.steps[i]] = [p.steps[i], p.steps[i + 1]]; renumberSteps(); renderEditor(); }, "Move down"); dn.disabled = i === p.steps.length - 1; hd.appendChild(dn);
    hd.appendChild(btn("✕", "small ghost danger", () => { p.steps.splice(i, 1); renumberSteps(); renderEditor(); }, "Remove step"));
    r.appendChild(hd);
    const g = el("div", "two");
    const a = textInput(s, "action", { placeholder: "Divide both sides by (x - 2)" }); a.setAttribute("aria-label", "Step " + (i + 1) + " action");
    const res = textInput(s, "resultingStatement", { placeholder: "(x + 5) = (3x - 1)" }); res.setAttribute("aria-label", "Step " + (i + 1) + " resulting statement");
    g.appendChild(a); g.appendChild(res); r.appendChild(g);
    L.appendChild(r);
  });
  L.appendChild(btn("+ Add step", "small", () => { p.steps.push({ stepNumber: p.steps.length + 1, action: "", resultingStatement: "", isError: false }); renderEditor(); }));
  L.appendChild(el("div", "", "")).style.height = "12px";
  L.appendChild(field("Correction (the right working)", textInput(p, "correction", { multi: true, rows: 4 }), "Text. Put maths in $…$ to typeset it, or $$…$$ for its own line."));
  L.appendChild(field("Correct answer", textInput(p, "correctAnswer", { placeholder: "x = 2, 3" })));
  L.appendChild(field("Takeaway", textInput(p, "takeaway", { multi: true, rows: 3 })));

  const rsel = el("select"); const none = el("option", "", "No bonus question"); none.value = ""; rsel.appendChild(none);
  data.rules.forEach(r => { const o = el("option", "", r); o.value = r; rsel.appendChild(o); });
  if (p.rule && !data.rules.includes(p.rule)) { const o = el("option", "", p.rule + " (not in the rules list)"); o.value = p.rule; rsel.appendChild(o); }
  rsel.value = p.rule || "";
  rsel.onchange = () => { p.rule = rsel.value || undefined; if (p.notChoices) p.notChoices = p.notChoices.filter(x => x !== p.rule); renderEditor(); };
  L.appendChild(field("Bonus question: rule broken (optional)", rsel, "Players who find the mistake are asked which rule was broken. Manage the list on the Rules tab."));
  if (p.rule) {
    const box = el("div", "checks");
    data.rules.filter(r => r !== p.rule).forEach(r => {
      const l = el("label"); const c = el("input"); c.type = "checkbox"; c.checked = (p.notChoices || []).includes(r);
      c.onchange = () => { const set = new Set(p.notChoices || []); c.checked ? set.add(r) : set.delete(r); p.notChoices = [...set]; edChanged(); };
      l.appendChild(c); l.appendChild(document.createTextNode(r)); box.appendChild(l);
    });
    L.appendChild(field("Never offer these as wrong answers (too similar to the right one)", box));
  }
  renderPreview();
}

function renderPreview() {
  const p = ed.p, pv = $("pv"); pv.innerHTML = "";
  const head = $("pvHead"); head.innerHTML = "";
  const d = p && Number.isInteger(p.number) && p.number > 0 ? addDays(data.settings.launchDate, p.number - 1) : null;
  head.appendChild(el("b", "", "Preview"));
  head.appendChild(document.createTextNode(d ? "· plays on " + fmtDate(d) : "· set a number to schedule it"));
  if (p && p.difficulty) head.appendChild(el("span", "tag " + p.difficulty, p.difficulty));

  const issues = $("pvIssues"); issues.innerHTML = "";
  const r = p && typeof p === "object" ? (ed.target ? puzzleIssuesFor(p, ed.target) : puzzleIssuesFor(p, null)) : { errors: ["Not a puzzle object"], warnings: [] };
  if (r.errors.length || r.warnings.length) {
    const box = el("div", "banner " + (r.errors.length ? "bad" : "warn")); const ul = el("ul", "issues");
    r.errors.forEach(e => ul.appendChild(el("li", "", e))); r.warnings.forEach(w => ul.appendChild(el("li", "", w)));
    box.appendChild(ul); issues.appendChild(box);
  }
  $("edNote").textContent = r.errors.length ? r.errors.length + " problem(s): you can save, but not publish until fixed" : "";
  if (!p || typeof p !== "object") return;

  const card = el("div", "card");
  rich(card.appendChild(el("p", "prompt")), p.goal || "Find the first step where the working goes wrong.");
  const board = el("div", "board");
  board.appendChild(statement(el("div", "stmt"), p.initialStatement || ""));
  (Array.isArray(p.steps) ? p.steps : []).forEach((s, i) => {
    if (!s || typeof s !== "object") return;
    const b = el("div", "step" + (s.isError ? " right" : ""));
    b.appendChild(el("span", "n", String(i + 1)));
    b.appendChild(rich(el("span", "act"), s.action || ""));
    if (s.isError) b.appendChild(el("span", "mark", "Mistake"));
    board.appendChild(b);
    board.appendChild(statement(el("div", "stmt"), s.resultingStatement || ""));
  });
  card.appendChild(board);
  const res = el("div", "panel");
  const sec = (label, node) => { res.appendChild(el("span", "k", label)); res.appendChild(node); };
  if (p.rule) sec("Rule broken (bonus)", el("p", "", p.rule));
  sec("Correct working", rich(el("p"), p.correction || ""));
  sec("Answer", statement(el("div", "answer"), p.correctAnswer || ""));
  sec("Takeaway", rich(el("p"), p.takeaway || ""));
  card.appendChild(res);
  pv.appendChild(card);
}
function puzzleIssuesFor(p, target) {
  const r = V.validatePuzzle(p, data.rules);
  const clash = data.puzzles.find(q => q !== target && q.number === p.number);
  if (clash) r.errors.push("number " + p.number + " is already used by \"" + clash.topic + "\"");
  const idc = data.puzzles.find(q => q !== target && q.id === p.id);
  if (idc) r.errors.push("id " + p.id + " is already used by puzzle #" + idc.number);
  return r;
}

async function saveEditor() {
  const p = normalize(ed.p);
  if (!p || typeof p !== "object" || Array.isArray(p)) { alert("Fix the JSON first: it must be one puzzle { … }."); return; }
  if (!Number.isInteger(p.number) || p.number < 1) { alert("Give the puzzle a number (1 or more)."); return; }
  const clash = data.puzzles.find(q => q !== ed.target && q.number === p.number);
  if (clash) {
    const c = await ask("Number " + p.number + " is taken", ["\"" + clash.topic + "\" already has number " + p.number + "."],
      [["Swap their numbers", "swap", "primary"], ["Go back", null, "ghost"]]);
    if (c !== "swap") return;
    if (!ed.target) { alert("A new puzzle can't swap. Pick a free number, e.g. " + (maxNum() + 1) + "."); return; }
    setNumber(clash, ed.target.number);
  }
  if (ed.target) {
    const moved = ed.target.number !== p.number;
    if ((dateOf(ed.target) <= todayStr) && !(await confirmPastChange([ed.target], moved ? "renumbering" : "edit"))) return;
    Object.keys(ed.target).forEach(k => delete ed.target[k]); Object.assign(ed.target, p);
  } else data.puzzles.push(p);
  $("editDlg").close(); ed = null; changed();
}

function tryPuzzle(p) {
  try { localStorage.setItem(TRY_KEY, JSON.stringify({ puzzle: tidyPuzzle(normalize(p)), rules: data.rules })); } catch (e) { alert("Couldn't start a test game: " + e.message); return; }
  window.open("index.html?try=1", "_blank");
}

// ---------------------------------------------------------------- import
let pending = [];
async function readImport() {
  const texts = [];
  for (const f of $("impFiles").files) texts.push({ name: f.name, text: await f.text() });
  if ($("impText").value.trim()) texts.push({ name: "pasted JSON", text: $("impText").value });
  const items = [], problems = [];
  texts.forEach(({ name, text }) => {
    let v; try { v = JSON.parse(text.replace(/^﻿/, "")); } catch (e) { problems.push(name + ": not valid JSON (" + e.message + ")"); return; }
    (Array.isArray(v) ? v : [v]).forEach((p, i) => {
      if (!p || typeof p !== "object" || Array.isArray(p)) { problems.push(name + ": item " + (i + 1) + " is not a puzzle object"); return; }
      items.push({ src: name, p: normalize(p) });
    });
  });
  return { items, problems };
}
async function checkImport() {
  const { items, problems } = await readImport();
  const mode = $("impMode").value, out = $("impResult"); out.innerHTML = "";
  let next = maxNum(); const taken = new Set(data.puzzles.map(p => p.number));
  pending = items.map(({ src, p }) => {
    let action = "new";
    if (!Number.isInteger(p.number) || p.number < 1) { setNumber(p, ++next); action = "numbered"; }
    else if (taken.has(p.number)) { if (mode === "replace") action = "replace"; else { setNumber(p, ++next); action = "renumbered"; } }
    else next = Math.max(next, p.number);
    taken.add(p.number);
    return { src, p, action };
  });
  const list = el("div", "implist");
  problems.forEach(x => list.appendChild(el("div", "e", "✗ " + x)));
  pending.forEach(({ src, p, action }) => {
    const d = el("div");
    const label = { new: "new", numbered: "new (given #" + p.number + ")", renumbered: "added as #" + p.number, replace: "replaces #" + p.number }[action];
    d.appendChild(el("span", "pill " + (action === "replace" ? "wrn" : "new"), label));
    d.appendChild(document.createTextNode(" #" + p.number + " · " + (p.topic || "(no topic)") + " · from " + src + " "));
    const r = V.validatePuzzle(p, data.rules);
    if (r.errors.length) { const s = el("span", "pill err", r.errors.length + " problem(s)"); s.title = r.errors.join("\n"); d.appendChild(s); }
    list.appendChild(d);
  });
  if (!pending.length && !problems.length) list.appendChild(el("div", "", "Choose a file or paste some JSON first."));
  out.appendChild(list);
  if (pending.some(x => V.validatePuzzle(x.p, data.rules).errors.length)) out.appendChild(el("p", "hint", "Puzzles with problems are imported too; fix them in the editor before publishing (hover a red label to see what's wrong)."));
  $("impGo").disabled = !pending.length;
  $("impGo").textContent = "Import " + pending.length + " puzzle" + (pending.length === 1 ? "" : "s");
}
async function doImport() {
  const replacing = pending.filter(x => x.action === "replace").map(x => data.puzzles.find(q => q.number === x.p.number));
  if (replacing.length && !(await confirmPastChange(replacing, "import"))) return;
  pending.forEach(({ p, action }) => {
    if (action === "replace") { const i = data.puzzles.findIndex(q => q.number === p.number); data.puzzles[i] = p; }
    else data.puzzles.push(p);
  });
  const n = pending.length; pending = [];
  $("importDlg").close(); tab = "puzzles"; selectTab("puzzles"); changed();
  showToast("Imported " + n + " puzzle" + (n === 1 ? "" : "s") + ". Review them, then Publish.");
}
function showToast(t, cls) { const b = el("div", "banner " + (cls || "ok"), t); $("toasts").appendChild(b); setTimeout(() => b.remove(), 8000); }

// ---------------------------------------------------------------- publish dialog
function openPublish() {
  const v = validation(), sum = $("pubSummary"); sum.innerHTML = "";
  $("pubLog").innerHTML = ""; $("pubGo").hidden = false; $("pubGo").disabled = false; $("pubClose").textContent = "Cancel";
  const ch = changes(); const ul = el("ul", "issues"); ch.forEach(c => ul.appendChild(el("li", "", c))); sum.appendChild(ul);
  $("pubMsg").value = "Admin: " + (ch.join("; ") || "update").slice(0, 120);
  if (!gh) { sum.appendChild(el("div", "banner info", "Sign in first to publish. You can also download puzzles.json from the Puzzles tab.")); $("pubGo").disabled = true; }
  if (v.errors.length) {
    const b = el("div", "banner bad", "Fix these first (the site would refuse to deploy them):"); const l = el("ul", "issues"); v.errors.slice(0, 12).forEach(e => l.appendChild(el("li", "", e))); b.appendChild(l); sum.appendChild(b);
    $("pubGo").disabled = true;
  } else if (v.warnings.length) sum.appendChild(el("p", "hint", v.warnings.length + " warning(s), shown on the Dashboard. These don't block publishing."));
  $("pubDlg").showModal();
}
async function runPublish() {
  const log = t => $("pubLog").appendChild(el("div", "", t));
  $("pubGo").disabled = true;
  try {
    const made = await publish($("pubMsg").value.trim() || "Admin: update puzzles", log);
    log("✓ Published. The site updates in about a minute; the Dashboard shows the deploy status.");
    $("pubGo").hidden = true; $("pubClose").textContent = "Close";
    renderAll();
    return made;
  } catch (e) {
    const d = el("div", "", "✗ " + (e.status === 403 || e.status === 401 ? "GitHub refused: " + e.message + ". Check the token still has Contents: Read and write." : e.message)); d.style.color = "var(--bad)"; $("pubLog").appendChild(d);
    $("pubGo").disabled = false;
  }
}

// ---------------------------------------------------------------- wiring
function selectTab(t) {
  tab = t;
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
  ["dash", "puzzles", "rules", "settings"].forEach(x => $("tab-" + x).hidden = x !== t);
  renderAll();
}
function openSignIn() {
  const c = readConf();
  $("siRepo").value = guessRepo(); $("siBranch").value = c.branch || "main"; $("siToken").value = ""; $("siErr").textContent = "";
  $("siRemember").checked = false;
  $("signinDlg").showModal(); $("siToken").focus();
}
document.querySelectorAll("#tabs button").forEach(b => b.onclick = () => selectTab(b.dataset.tab));
$("search").oninput = renderPuzzles; $("filter").onchange = renderPuzzles;
$("newBtn").onclick = () => openEditor(null);
$("exportBtn").onclick = () => {
  const a = el("a"); a.href = URL.createObjectURL(new Blob([serialize("puzzles")], { type: "application/json" })); a.download = "puzzles.json"; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
$("importBtn").onclick = () => { $("impFiles").value = ""; $("impText").value = ""; $("impResult").innerHTML = ""; $("impGo").disabled = true; $("impGo").textContent = "Import"; pending = []; $("importDlg").showModal(); };
$("impCheck").onclick = checkImport; $("impFiles").onchange = checkImport; $("impMode").onchange = checkImport; $("impGo").onclick = doImport;
$("signinBtn").onclick = () => gh ? signOut() : openSignIn();
$("siGo").onclick = async () => {
  $("siErr").textContent = ""; $("siGo").disabled = true; $("siGo").textContent = "Signing in…";
  try { await signIn($("siRepo").value.trim(), $("siBranch").value.trim(), $("siToken").value.trim(), $("siRemember").checked); $("signinDlg").close(); renderAll(); }
  catch (e) { $("siErr").textContent = e.message; }
  finally { $("siGo").disabled = false; $("siGo").textContent = "Sign in"; }
};
$("siToken").onkeydown = e => { if (e.key === "Enter") $("siGo").click(); };
$("publishBtn").onclick = openPublish; $("pubGo").onclick = runPublish; $("pubClose").onclick = () => $("pubDlg").close();
$("discardBtn").onclick = async () => {
  const ok = await ask("Discard all unpublished changes?", ["This puts everything back to how it is on " + (gh ? "GitHub" : "the live site") + ". It can't be undone."], [["Discard", true, "danger"], ["Keep my changes", false, "ghost"]]);
  if (!ok) return;
  KINDS.forEach(k => { data[k] = base[k] ? JSON.parse(base[k]) : (k === "settings" ? { ...DEFAULT_SETTINGS } : []); });
  changed();
};
$("edFormTab").onclick = () => { ed.view = "form"; if (ed.p && typeof ed.p === "object") renderEditor(); };
$("edJsonTab").onclick = () => { ed.view = "json"; renderEditor(); };
$("edCancel").onclick = () => { $("editDlg").close(); ed = null; };
$("edSave").onclick = saveEditor;
$("edTry").onclick = () => tryPuzzle(ed.p);
$("edDelete").onclick = async () => { const t = ed.target; $("editDlg").close(); ed = null; await removePuzzle(t); };

// ---------------------------------------------------------------- start
(async function start() {
  const token = sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY);
  let draft = null; try { draft = JSON.parse(localStorage.getItem(DRAFT_KEY)); } catch (e) {}
  try {
    if (token) {
      const c = readConf(); const [owner, repo] = (c.repo || guessRepo()).split("/");
      gh = { owner, repo, branch: c.branch || "main", token };
      try { adopt(await loadFromGitHub(), false); refreshDeploy(); }
      catch (e) { gh = null; showToast("Couldn't sign in automatically (" + e.message + "). Showing the live files.", "warn"); adopt(await loadFromSite(), false); }
    } else adopt(await loadFromSite(), false);
  } catch (e) { $("banners").appendChild(el("div", "banner bad", "Couldn't load the puzzle files: " + e.message)); }

  if (draft && draft.data) {
    const sameBase = KINDS.every(k => draft.base[k] === base[k]);
    if (sameBase) { data = draft.data; showToast("Restored your unpublished changes from last time."); }
    else {
      const when = draft.at ? new Date(draft.at).toLocaleString() : "earlier";
      const keep = await ask("Restore unpublished changes?", ["You have changes from " + when + " that were never published, but the files have been updated since. Restoring puts your version back on top: anything changed elsewhere in the meantime would be overwritten when you publish."], [["Restore my changes", true, "primary"], ["Discard them", false, "ghost danger"]]);
      if (keep) data = draft.data; else localStorage.removeItem(DRAFT_KEY);
    }
  }
  renderAll();
})();
