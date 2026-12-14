// Blunder – game logic. Puzzles come from puzzles.json (fixed id + date); rule names from rules.json.
const $ = id => document.getElementById(id);
const K = "blunder.v1";
const DIFF = ["", "EASY", "MEDIUM", "HARD"];
const STEP_PTS = [300, 200, 100], RULE_PTS = 100;

function load() { try { return JSON.parse(localStorage.getItem(K)) || {}; } catch (e) { return {}; } }
function save(s) { try { localStorage.setItem(K, JSON.stringify(s)); } catch (e) {} }
function dayNum() { const d = new Date(); return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5); }
function dateStr() { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function pad(n) { return String(n).padStart(6, "0"); }

// ---------- math rendering (KaTeX) ----------
// Statements (start, step results, fix) are LaTeX. Text fields (goal, action, why) may hold inline math in $…$.
// If KaTeX failed to load, fall back to showing the source so the game still works.
function tex(target, src, display) {
  if (window.katex) {
    try { katex.render(src, target, { displayMode: display, throwOnError: false, strict: false }); return target; } catch (e) {}
  }
  target.textContent = src; target.classList.add("raw");
  return target;
}
function rich(target, text) {
  target.textContent = "";
  String(text).split(/(\$[^$]+\$)/).forEach(part => {
    if (!part) return;
    if (part.length > 2 && part[0] === "$" && part[part.length - 1] === "$") target.appendChild(tex(el("span", "m"), part.slice(1, -1), false));
    else target.appendChild(document.createTextNode(part));
  });
  return target;
}
function mathEl(cls, src) { return tex(el("div", cls), src, true); }

const today = dayNum(), todayStr = dateStr();
let PUZZLES = [], RULES = [], daily = null, pool = [], poolPos = 0;
let S = load();
S.stats = Object.assign({ played: 0, wins: 0, streak: 0, max: 0, last: null, dist: [0, 0, 0], rules: 0, score: 0 }, S.stats || {});
let practice = false, pCur = null, practiceScore = 0, st; // st = {picks:[], done, won, rule, score}
let shown = 0; // score currently drawn in the HUD

// ---------- seeded RNG so every player sees the same bonus choices ----------
function rng(seed) { return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function shuffle(a, r = Math.random) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function ruleChoices(p) {
  const r = rng(p.id * 7919 + 17);
  // notChoices: rules too close to the answer to be fair distractors for this puzzle.
  const skip = new Set([p.rule].concat(p.notChoices || []));
  const wrong = shuffle(RULES.filter(x => !skip.has(x)), r).slice(0, 3);
  return shuffle(wrong.concat(p.rule), r);
}

// ---------- 8-bit sound effects ----------
let actx = null;
function sfx(kind) {
  if (S.mute) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const seq = { right: [523, 659, 784, 1047], wrong: [220, 147], bonus: [988, 1319], miss: [330, 262], lose: [392, 330, 262, 196], tap: [660] }[kind] || [440];
    const len = kind === "tap" ? 0.04 : 0.09;
    seq.forEach((f, i) => {
      const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime + i * len;
      o.type = "square"; o.frequency.value = f;
      g.gain.setValueAtTime(0.06, t); g.gain.exponentialRampToValueAtTime(0.001, t + len * 0.95);
      o.connect(g).connect(actx.destination); o.start(t); o.stop(t + len);
    });
  } catch (e) {}
}

// ---------- state ----------
function cur() { return practice ? pCur : daily; }
function initState() {
  if (practice) { st = { picks: [], done: false, won: false, score: 0 }; return; }
  if (!(S.daily && S.daily.date === todayStr && S.daily.id === daily.id))
    S.daily = { date: todayStr, id: daily.id, picks: [], done: false, won: false, score: 0 };
  st = S.daily; st.score = st.score || 0;
}
function hudScore() { return practice ? practiceScore : S.stats.score; }
function addPoints(n) {
  st.score += n;
  if (practice) practiceScore += n; else S.stats.score += n;
}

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
  if (shown === target) { out.textContent = pad(target); return; }
  const from = shown, t0 = performance.now();
  shown = target;
  (function step(now) {
    const k = Math.min(1, (now - t0) / 600);
    out.textContent = pad(Math.round(from + (target - from) * k));
    if (k < 1) requestAnimationFrame(step);
  })(t0);
}

function renderEmpty() {
  $("mode").textContent = "NONE"; $("topic").textContent = "NO SIGNAL"; $("diff").style.display = "none"; $("lives").textContent = "";
  $("prompt").textContent = "No stage is scheduled for today. Insert coin tomorrow!";
  $("board").innerHTML = '<div class="stmt">— NO SIGNAL —</div>'; $("keys").textContent = ""; $("result").innerHTML = "";
  rollScore();
  if (pool.length) {
    const row = el("div", "row"), b = el("button", "pbtn go", "▶ PLAY A PAST STAGE");
    b.onclick = nextPractice; row.appendChild(b); $("result").appendChild(row);
  }
}

function render() {
  const p = cur();
  if (!p) return renderEmpty();
  const misses = st.picks.filter(i => i !== p.bad).length;
  $("mode").textContent = (practice ? "PRACTICE " : "DAILY ") + String(p.id).padStart(2, "0");
  $("topic").textContent = p.topic.toUpperCase();
  const dc = $("diff"); dc.style.display = ""; dc.textContent = DIFF[p.difficulty] || ""; dc.className = "chip d" + p.difficulty;
  rich($("prompt"), p.goal);
  const lives = $("lives"); lives.innerHTML = "";
  for (let i = 0; i < 3; i++) lives.appendChild(el("span", i < 3 - misses ? "" : "gone", "♥"));
  lives.setAttribute("aria-label", (3 - misses) + " lives left");
  rollScore();

  const b = $("board"); b.innerHTML = "";
  b.appendChild(mathEl("stmt", p.start));
  p.steps.forEach((s, i) => {
    const btn = el("button", "step");
    btn.appendChild(el("span", "cur", "▶"));
    btn.appendChild(el("span", "n", "STEP " + (i + 1)));
    btn.appendChild(rich(el("span", "act"), s.action));
    const picked = st.picks.includes(i);
    if (picked || (st.done && i === p.bad)) {
      const ok = i === p.bad;
      btn.classList.add(ok ? "right" : "wrong");
      btn.appendChild(el("span", "mark", ok ? "✔ BLUNDER" : "✖ LEGAL"));
    }
    btn.disabled = st.done || picked;
    btn.onclick = () => pick(i);
    b.appendChild(btn);
    b.appendChild(mathEl("stmt", s.result));
  });
  $("keys").textContent = st.done ? "" : "PRESS 1–" + p.steps.length + " OR CLICK A STEP";
  renderResult();
}

function pick(i) {
  const p = cur();
  if (st.done || st.picks.includes(i)) return;
  st.picks.push(i);
  if (i === p.bad) {
    st.done = true; st.won = true;
    addPoints(STEP_PTS[st.picks.length - 1]);
    $("msg").textContent = ""; sfx("right");
  } else if (st.picks.length >= 3) {
    st.done = true; st.won = false; $("msg").textContent = ""; sfx("lose");
  } else {
    $("msg").textContent = "✖ THAT STEP IS LEGAL. -1 LIFE"; sfx("wrong");
  }
  if (st.done && !practice) recordStats();
  if (!practice) save(S);
  render();
  if (i !== p.bad) {
    const b = $("board"); b.classList.remove("flash"); void b.offsetWidth; b.classList.add("flash");
    const btn = b.querySelectorAll(".step")[i]; if (btn) btn.classList.add("shake");
  }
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
  const squares = st.picks.map(i => i === p.bad ? "🟩" : "🟥").join("");
  const brain = st.won ? (st.rule === p.rule ? " 🧠" : " 🤔") : "";
  return "BLUNDER #" + p.id + " ★ " + st.score + " PTS\n" + squares + brain;
}

function renderResult() {
  const r = $("result"), p = cur(); r.innerHTML = "";
  if (!st.done) return;

  // Stage 2: bonus question, asked only after the blunder is found.
  if (st.won && st.rule === undefined) {
    const q = el("div", "panel bonus");
    q.appendChild(el("h2", "", "★ BONUS ROUND ★"));
    q.appendChild(el("p", "", "You found it! For +" + RULE_PTS + " pts: which rule did Step " + (p.bad + 1) + " break?"));
    const list = el("div", "choices");
    ruleChoices(p).forEach((c, i) => {
      const b = el("button", "choice"); b.dataset.key = "abcd"[i];
      b.appendChild(el("b", "", "ABCD"[i])); b.appendChild(el("span", "", c));
      b.onclick = () => answerRule(c);
      list.appendChild(b);
    });
    q.appendChild(list);
    r.appendChild(q);
    $("keys").textContent = "PRESS A–D OR CLICK AN ANSWER";
    return;
  }

  const d = el("div", "panel " + (st.won ? "win" : "lose"));
  d.appendChild(el("h2", "", st.won ? "STAGE CLEAR!" : "GAME OVER"));
  const tally = el("div", "tally");
  const line = (label, val) => { const l = el("div", "", label + " "); l.appendChild(el("span", "", val)); tally.appendChild(l); };
  if (st.won) {
    line("BLUNDER FOUND ON TRY " + st.picks.length + " ....", "+" + STEP_PTS[st.picks.length - 1]);
    line("RULE BONUS ............", st.rule === p.rule ? "+" + RULE_PTS : "+0");
  } else line("BLUNDER NOT FOUND .....", "+0");
  line("STAGE TOTAL ...........", st.score + " PTS");
  d.appendChild(tally);

  d.appendChild(el("span", "k", "THE BLUNDER"));
  d.appendChild(rich(el("p"), "Step " + (p.bad + 1) + ": " + p.steps[p.bad].action));
  d.appendChild(el("span", "k", "RULE BROKEN"));
  const rl = el("p", "", p.rule);
  if (st.won && st.rule !== p.rule) rl.textContent += "  (you picked: " + st.rule + ")";
  d.appendChild(rl);
  d.appendChild(el("span", "k", "WHY"));
  d.appendChild(rich(el("p"), p.why));
  d.appendChild(el("span", "k", "CORRECT PATH"));
  d.appendChild(mathEl("fix", p.fix));

  const row = el("div", "row");
  if (!practice) {
    const sh = el("button", "pbtn go", "⇪ SHARE SCORE");
    sh.onclick = async () => {
      const t = shareText(); sfx("tap");
      try { await navigator.clipboard.writeText(t); sh.textContent = "✔ COPIED!"; }
      catch (e) { let ta = d.querySelector("textarea"); if (!ta) { ta = el("textarea"); ta.rows = 2; d.appendChild(ta); } ta.value = t; ta.select(); }
    };
    row.appendChild(sh);
  }
  if (pool.length) { const pr = el("button", "pbtn", practice ? "▶ NEXT STAGE" : "▶ PRACTICE"); pr.onclick = nextPractice; row.appendChild(pr); }
  if (practice && daily) { const bk = el("button", "pbtn alt", "◀ DAILY"); bk.onclick = backToDaily; row.appendChild(bk); }
  d.appendChild(row);
  if (!practice) { const c = el("div", "cd"); c.id = "cd"; d.appendChild(c); }
  r.appendChild(d);
  tick();
}

function tick() {
  const c = $("cd"); if (!c) return;
  const n = new Date(), t = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1);
  const s = Math.floor((t - n) / 1000), f = v => String(v).padStart(2, "0");
  c.innerHTML = "NEXT STAGE IN <span></span>";
  c.lastChild.textContent = f(Math.floor(s / 3600)) + ":" + f(Math.floor(s % 3600 / 60)) + ":" + f(s % 60);
}
setInterval(tick, 1000);

function showStats() {
  const s = S.stats;
  $("statGrid").innerHTML = "";
  [["PLAYED", s.played], ["WIN %", s.played ? Math.round(100 * s.wins / s.played) : 0], ["STREAK", s.streak],
   ["BEST", s.max], ["RULE %", s.wins ? Math.round(100 * s.rules / s.wins) : 0], ["SCORE", s.score]].forEach(([k, v]) => {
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
  sfx("tap"); $("statDlg").showModal();
}

function setSoundLabel() { $("sndBtn").textContent = S.mute ? "♪ OFF" : "♪ ON"; }
$("helpBtn").onclick = () => { sfx("tap"); $("helpDlg").showModal(); };
$("statBtn").onclick = showStats;
$("sndBtn").onclick = () => { S.mute = !S.mute; save(S); setSoundLabel(); sfx("tap"); };
setSoundLabel();

document.addEventListener("keydown", e => {
  if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open]") || !st) return;
  const p = cur(); if (!p) return;
  const k = e.key.toLowerCase();
  if (!st.done && /^[1-9]$/.test(k) && +k <= p.steps.length) { pick(+k - 1); return; }
  const c = document.querySelector('.choice[data-key="' + k + '"]');
  if (c) c.click();
});

Promise.all([
  fetch("puzzles.json", { cache: "no-store" }).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }),
  fetch("rules.json", { cache: "no-store" }).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
]).then(([list, rules]) => {
  PUZZLES = list; RULES = rules;
  daily = PUZZLES.find(p => p.date === todayStr) || null;
  pool = shuffle(PUZZLES.filter(p => p.date < todayStr));
  if (daily) initState();
  shown = practice ? practiceScore : Math.max(0, S.stats.score - (st && st.score || 0));
  render();
  if (!S.seen) { S.seen = 1; save(S); $("helpDlg").showModal(); }
}).catch(() => { $("prompt").textContent = "CONNECTION LOST. Please refresh."; });
