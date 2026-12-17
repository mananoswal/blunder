// Blunder – game logic.
// Data: puzzles.json (puzzle number N is played on settings.launchDate + N − 1), rules.json, settings.json.
const $ = id => document.getElementById(id);
const { el, rich, statement, localDate, dateFor } = Blunder;
const K = "blunder.v1";
const STEP_PTS = [300, 200, 100], RULE_PTS = 100;
const DEFAULT_PROMPT = "Find the first step where the working goes wrong.";

function load() { try { return JSON.parse(localStorage.getItem(K)) || {}; } catch (e) { return {}; } }
function save(s) { try { localStorage.setItem(K, JSON.stringify(s)); } catch (e) {} }
function dayNum() { const d = new Date(); return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5); }

const today = dayNum(), todayStr = localDate();
let PUZZLES = [], RULES = [], SETTINGS = {}, daily = null, pool = [], poolPos = 0;
let S = load();
S.stats = Object.assign({ played: 0, wins: 0, streak: 0, max: 0, last: null, dist: [0, 0, 0], rules: 0, score: 0 }, S.stats || {});
let practice = false, pCur = null, practiceScore = 0, st; // st = {picks:[], done, won, rule, score}
let shown = 0; // score currently drawn

const bad = p => p.errorStepNumber - 1;   // 0-based index of the wrong step

// ---------- bonus question: seeded so every player sees the same four choices ----------
function rng(seed) { return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function shuffle(a, r = Math.random) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function hasBonus(p) { return !!p.rule && RULES.includes(p.rule); }
function ruleChoices(p) {
  const r = rng(p.number * 7919 + 17);
  // notChoices: rules too close to the answer to be fair wrong answers for this puzzle.
  const skip = new Set([p.rule].concat(p.notChoices || []));
  const wrong = shuffle(RULES.filter(x => !skip.has(x)), r).slice(0, 3);
  return shuffle(wrong.concat(p.rule), r);
}

// ---------- soft sound effects (off by default) ----------
let actx = null;
function sfx(kind) {
  if (!S.sound) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const seq = { right: [660, 880], wrong: [300], bonus: [880, 1175], miss: [350], lose: [440, 330], tap: [700] }[kind] || [500];
    seq.forEach((f, i) => {
      const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime + i * 0.09;
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.08, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 0.18);
    });
  } catch (e) {}
}

// ---------- state ----------
function cur() { return practice ? pCur : daily; }
function initState() {
  if (practice) { st = { picks: [], done: false, won: false, score: 0 }; return; }
  // Older saves stored the puzzle number as its id; accept those so today's progress isn't lost.
  const same = S.daily && S.daily.date === todayStr && (S.daily.id === daily.id || S.daily.id === daily.number);
  if (!same) S.daily = { date: todayStr, id: daily.id, picks: [], done: false, won: false, score: 0 };
  st = S.daily; st.id = daily.id; st.score = st.score || 0;
}
function hudScore() { return practice ? practiceScore : S.stats.score; }
function addPoints(n) { st.score += n; if (practice) practiceScore += n; else S.stats.score += n; }

function nextPractice() {
  // Past puzzles only, in shuffled order, so practice never spoils future days.
  if (!pool.length) return;
  if (poolPos >= pool.length) { shuffle(pool); poolPos = 0; }
  pCur = pool[poolPos++];
  if (!practice) shown = practiceScore;
  practice = true; initState(); $("msg").textContent = ""; sfx("tap"); render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function backToDaily() { practice = false; shown = S.stats.score; initState(); sfx("tap"); render(); }

// ---------- rendering ----------
function rollScore() {
  const target = hudScore(), out = $("score");
  if (shown === target) { out.textContent = target; return; }
  const from = shown, t0 = performance.now();
  shown = target;
  (function step(now) {
    const k = Math.min(1, (now - t0) / 500);
    out.textContent = Math.round(from + (target - from) * k);
    if (k < 1) requestAnimationFrame(step);
  })(t0);
}

function renderEmpty() {
  $("mode").textContent = "No puzzle today"; $("issue").textContent = "Special edition"; $("topic").textContent = ""; $("diff").textContent = ""; $("lives").textContent = "";
  $("prompt").textContent = "There's no puzzle scheduled for today. Check back tomorrow.";
  $("board").innerHTML = ""; $("keys").textContent = ""; $("result").innerHTML = "";
  rollScore();
  if (pool.length) {
    const row = el("div", "row"), b = el("button", "btn primary", "Play a past puzzle");
    b.onclick = nextPractice; row.appendChild(b); $("result").appendChild(row);
  }
}

function render() {
  const p = cur();
  if (!p) return renderEmpty();
  const misses = st.picks.filter(i => i !== bad(p)).length;
  $("mode").textContent = (practice ? "Practice · No. " : "Puzzle No. ") + p.number;
  $("issue").textContent = (practice ? "Archive · No. " : "No. ") + p.number;
  $("topic").textContent = p.topic;
  const dc = $("diff"); dc.textContent = p.difficulty; dc.className = "tag " + p.difficulty;
  rich($("prompt"), p.goal || DEFAULT_PROMPT);
  const lives = $("lives"); lives.innerHTML = "";
  for (let i = 0; i < 3; i++) lives.appendChild(el("i", i < 3 - misses ? "" : "gone"));
  lives.setAttribute("aria-label", (3 - misses) + " tries left"); lives.title = (3 - misses) + " tries left";
  rollScore();

  const b = $("board"); b.innerHTML = "";
  b.appendChild(statement(el("div", "stmt"), p.initialStatement));
  p.steps.forEach((s, i) => {
    const btn = el("button", "step");
    btn.appendChild(el("span", "n", String(i + 1))); btn.setAttribute("aria-label", "Step " + (i + 1));
    btn.appendChild(rich(el("span", "act"), s.action));
    const picked = st.picks.includes(i);
    if (picked || (st.done && i === bad(p))) {
      const ok = i === bad(p);
      btn.classList.add(ok ? "right" : "wrong");
      btn.appendChild(el("span", "mark", ok ? (st.won ? "Got it" : "The mistake") : "Fine"));
    }
    btn.disabled = st.done || picked;
    btn.onclick = () => pick(i);
    b.appendChild(btn);
    b.appendChild(statement(el("div", "stmt"), s.resultingStatement));
  });
  $("keys").textContent = st.done ? "" : "Click a step or press 1–" + p.steps.length;
  renderResult();
}

function pick(i) {
  const p = cur();
  if (st.done || st.picks.includes(i)) return;
  st.picks.push(i);
  if (i === bad(p)) {
    st.done = true; st.won = true;
    addPoints(STEP_PTS[st.picks.length - 1]);
    $("msg").textContent = ""; sfx("right");
  } else if (st.picks.length >= 3) {
    st.done = true; st.won = false; $("msg").textContent = ""; sfx("lose");
  } else {
    $("msg").textContent = "That step is fine. " + (3 - st.picks.length) + (3 - st.picks.length === 1 ? " try" : " tries") + " left."; sfx("wrong");
  }
  if (st.done && !practice) recordStats();
  if (!practice) save(S);
  render();
  if (i !== bad(p)) { const btn = $("board").querySelectorAll(".step")[i]; if (btn) btn.classList.add("shake"); }
}

function answerRule(choice) {
  const p = cur();
  if (st.rule !== undefined) return;
  st.rule = choice;
  const ok = choice === p.rule;
  if (ok) { addPoints(RULE_PTS); if (!practice) S.stats.rules++; }
  sfx(ok ? "bonus" : "miss");
  if (!practice) save(S);
  render();
}

function recordStats() {
  const s = S.stats; s.played++;
  if (st.won) { s.wins++; s.streak = (s.last === today - 1 || s.last === today) ? s.streak + 1 : 1; s.max = Math.max(s.max, s.streak); s.dist[st.picks.length - 1]++; }
  else s.streak = 0;
  s.last = today;
}

function shareText() {
  const p = cur();
  const squares = st.picks.map(i => i === bad(p) ? "🟩" : "🟥").join("");
  const brain = st.won && hasBonus(p) ? (st.rule === p.rule ? " 🧠" : " 🤔") : "";
  return "Blunder #" + p.number + " · " + st.score + " pts\n" + squares + brain + "\n" + location.href.split("#")[0].split("?")[0];
}

function section(parent, label, node) { parent.appendChild(el("span", "k", label)); parent.appendChild(node); }

function renderResult() {
  const r = $("result"), p = cur(); r.innerHTML = "";
  if (!st.done) return;

  // Bonus question, asked only after the mistake is found, and only if the puzzle names a rule.
  if (st.won && hasBonus(p) && st.rule === undefined) {
    const q = el("div", "panel");
    q.appendChild(el("h2", "", "Found it! Bonus question"));
    q.appendChild(el("p", "sub", "For " + RULE_PTS + " more points: which rule did step " + p.errorStepNumber + " break?"));
    const list = el("div", "choices");
    ruleChoices(p).forEach((c, i) => {
      const b = el("button", "choice"); b.dataset.key = "abcd"[i];
      b.appendChild(el("b", "", "ABCD"[i])); b.appendChild(el("span", "", c));
      b.onclick = () => answerRule(c);
      list.appendChild(b);
    });
    q.appendChild(list);
    r.appendChild(q);
    $("keys").textContent = "Click an answer or press A–D";
    return;
  }

  const d = el("div", "panel " + (st.won ? "win" : "lose"));
  if (st.won) { const s = el("div", "stamp", st.score + " pts"); s.appendChild(el("small", "", ["Sharp eye", "Well spotted", "Got there"][st.picks.length - 1])); d.appendChild(s); }
  d.appendChild(el("h2", "", st.won ? ["Spotted it.", "Solved.", "Just in time."][st.picks.length - 1] : "Out of tries."));
  d.appendChild(el("p", "sub", st.won ? "You found the mistake on try " + st.picks.length + "." : "The mistake was in step " + p.errorStepNumber + "."));
  const sq = el("div", "squares"); sq.setAttribute("aria-hidden", "true");
  const box = (cls, cap, tip) => { const f = el("span", "sqbox"); f.title = tip; f.appendChild(el("span", "sq " + cls)); f.appendChild(el("span", "cap", cap)); sq.appendChild(f); };
  for (let i = 0; i < 3; i++) {
    const pick = st.picks[i];
    if (pick === undefined) box("e", "Try " + (i + 1), "Try " + (i + 1) + ": not needed");
    else if (pick === bad(p)) box("r", "Try " + (i + 1), "Try " + (i + 1) + ": found the mistake");
    else box("w", "Try " + (i + 1), "Try " + (i + 1) + ": that step was fine");
  }
  if (st.won && hasBonus(p)) {
    sq.appendChild(el("span", "sqgap"));
    const ok = st.rule === p.rule;
    box(ok ? "b" : "w", "Bonus", ok ? "Bonus question: right rule" : "Bonus question: wrong rule");
  }
  d.appendChild(sq);
  const tally = el("div", "tally");
  const line = (label, val, cls) => { tally.appendChild(el("span", cls || "", label)); tally.appendChild(el("span", cls || "", val)); };
  if (st.won) {
    line("Mistake found on try " + st.picks.length, "+" + STEP_PTS[st.picks.length - 1]);
    if (hasBonus(p)) line("Bonus question", st.rule === p.rule ? "+" + RULE_PTS : "+0");
  } else line("Mistake not found", "+0");
  line("Total", st.score + " pts", "total");
  d.appendChild(tally);

  section(d, "The mistake", rich(el("p"), "Step " + p.errorStepNumber + ": " + p.steps[bad(p)].action));
  if (hasBonus(p)) {
    const rl = el("p", "", p.rule);
    if (st.won && st.rule !== p.rule) rl.textContent += " (you picked: " + st.rule + ")";
    section(d, "Rule broken", rl);
  }
  section(d, "Correct working", rich(el("p"), p.correction));
  section(d, "Answer", statement(el("div", "answer"), p.correctAnswer));
  section(d, "Takeaway", rich(el("p", "takeaway"), p.takeaway));

  const row = el("div", "row");
  if (!practice) {
    const sh = el("button", "btn primary", "Share result");
    sh.onclick = async () => {
      const t = shareText(); sfx("tap");
      try { await navigator.clipboard.writeText(t); sh.textContent = "Copied!"; }
      catch (e) { let ta = d.querySelector("textarea"); if (!ta) { ta = el("textarea", "share"); ta.rows = 3; d.appendChild(ta); } ta.value = t; ta.select(); }
    };
    row.appendChild(sh);
  }
  if (pool.length) { const pr = el("button", "btn", practice ? "Another past puzzle" : "Practise past puzzles"); pr.onclick = nextPractice; row.appendChild(pr); }
  if (practice && daily) { const bk = el("button", "btn ghost", "Back to today's puzzle"); bk.onclick = backToDaily; row.appendChild(bk); }
  d.appendChild(row);
  if (!practice) { const c = el("div", "cd"); c.id = "cd"; d.appendChild(c); }
  r.appendChild(d);
  tick();
}

function tick() {
  const c = $("cd"); if (!c) return;
  const n = new Date(), t = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1);
  const s = Math.floor((t - n) / 1000), f = v => String(v).padStart(2, "0");
  c.textContent = "Next puzzle in ";
  c.appendChild(el("span", "", f(Math.floor(s / 3600)) + ":" + f(Math.floor(s % 3600 / 60)) + ":" + f(s % 60)));
}
setInterval(tick, 1000);

function showStats() {
  const s = S.stats;
  $("statGrid").innerHTML = "";
  [["Played", s.played], ["Win %", s.played ? Math.round(100 * s.wins / s.played) : 0], ["Streak", s.streak],
   ["Best streak", s.max], ["Bonus %", s.wins ? Math.round(100 * s.rules / s.wins) : 0], ["Points", s.score]].forEach(([k, v]) => {
    const c = el("div"); c.appendChild(el("b", "", v)); c.appendChild(el("small", "", k)); $("statGrid").appendChild(c);
  });
  const mx = Math.max(1, ...s.dist);
  $("dist").innerHTML = "";
  s.dist.forEach((v, i) => {
    const row = el("div", "bar", String(i + 1));
    const hit = st && st.won && !practice && st.picks.length === i + 1;
    const b = el("div", hit ? "hit" : "", v); b.style.width = Math.max(8, v / mx * 100) + "%";
    row.appendChild(b); $("dist").appendChild(row);
  });
  $("statDlg").showModal();
}

function setSoundLabel() { const b = $("sndBtn"); b.textContent = S.sound ? "Sound on" : "Sound off"; b.setAttribute("aria-pressed", S.sound ? "true" : "false"); }
$("helpBtn").onclick = () => $("helpDlg").showModal();
$("statBtn").onclick = showStats;
$("sndBtn").onclick = () => { S.sound = !S.sound; save(S); setSoundLabel(); sfx("tap"); };
setSoundLabel();

document.addEventListener("keydown", e => {
  if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open]") || !st) return;
  const p = cur(); if (!p) return;
  const k = e.key.toLowerCase();
  if (!st.done && /^[1-9]$/.test(k) && +k <= p.steps.length) { pick(+k - 1); return; }
  const c = document.querySelector('.choice[data-key="' + k + '"]');
  if (c) c.click();
});

const getJSON = f => fetch(f, { cache: "no-store" }).then(r => { if (!r.ok) throw new Error(f + " " + r.status); return r.json(); });
// "Try it" from the admin page: play one unpublished puzzle without touching saved stats.
function startTry() {
  let t = null; try { t = JSON.parse(localStorage.getItem("blunder.admin.try")); } catch (e) {}
  if (!t || !t.puzzle) { $("prompt").textContent = "Nothing to try. Use Try it in the admin page."; return; }
  RULES = t.rules || []; pCur = t.puzzle; practice = true; pool = [];
  $("notice").textContent = "Test play of puzzle #" + pCur.number + " from the admin page. Nothing is saved, and only you can see this."; $("notice").hidden = false;
  initState(); render();
}

if (new URLSearchParams(location.search).has("try")) startTry();
else Promise.all([getJSON("puzzles.json"), getJSON("rules.json"), getJSON("settings.json")]).then(([list, rules, settings]) => {
  PUZZLES = list; RULES = rules; SETTINGS = settings;
  PUZZLES.forEach(p => { p._date = dateFor(p, SETTINGS); });
  $("today").textContent = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  if (SETTINGS.announcement && SETTINGS.announcement.trim()) { rich($("notice"), SETTINGS.announcement); $("notice").hidden = false; }
  daily = PUZZLES.find(p => p._date === todayStr) || null;
  pool = shuffle(PUZZLES.filter(p => p._date < todayStr));
  if (daily) initState();
  shown = practice ? practiceScore : Math.max(0, S.stats.score - (st && st.score || 0));
  render();
  if (!S.seen) { S.seen = 1; save(S); $("helpDlg").showModal(); }
}).catch(() => { $("prompt").textContent = "Couldn't load today's puzzle. Please refresh the page."; });
