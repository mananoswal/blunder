// Blunder – shared helpers for the game and the admin page: math rendering and schedule dates.
//
// How text is shown:
//  * Statements (initialStatement, resultingStatement, correctAnswer) are maths.
//      - containing $…$        → mixed text with inline maths
//      - LaTeX (\ ^ _ { })     → typeset with KaTeX
//      - plain words ("x = 2 or x = 3") → shown as typed
//      - plain symbols ("(x - 2)(x + 5) = 0") → typeset with KaTeX
//  * Prose (goal, action, correction, takeaway) is text; put maths in $…$ (inline) or $$…$$ (own line).
//    Write \$ for a plain dollar sign, as in "costs \$5".
// If KaTeX is missing or a formula can't be typeset, the source text is shown instead.
(function (root) {
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function tex(target, src, display) {
    if (root.katex) {
      try { root.katex.render(src, target, { displayMode: display, throwOnError: true, strict: false }); return target; } catch (e) {}
    }
    target.textContent = src; target.classList.add("raw");
    return target;
  }
  function rich(target, text) {
    target.textContent = "";
    // \$ is a literal dollar sign, not maths.
    String(text == null ? "" : text).replace(/\\\$/g, "\u0000").split(/(\$\$[\s\S]+?\$\$|\$[^$]+\$)/).forEach(part => {
      if (!part) return;
      if (part.length > 4 && part.startsWith("$$") && part.endsWith("$$")) target.appendChild(tex(el("div", "m-block"), part.slice(2, -2), true));
      else if (part.length > 2 && part[0] === "$" && part[part.length - 1] === "$") target.appendChild(tex(el("span", "m"), part.slice(1, -1), false));
      else target.appendChild(document.createTextNode(part.replace(/\u0000/g, "$")));
    });
    return target;
  }
  function isTex(s) { return /[\\^_{}]/.test(s); }
  function statement(target, src) {
    src = String(src == null ? "" : src).trim();
    if (src.includes("$")) return rich(target, src);
    if (isTex(src) || !/[A-Za-z]{2,}/.test(src)) return tex(target, src, true);
    target.textContent = src; target.classList.add("plain");
    return target;
  }

  // Dates are local calendar days written YYYY-MM-DD.
  function localDate(d) { d = d || new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
  function addDays(iso, n) { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); }
  function daysBetween(a, b) { const t = s => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); }; return Math.round((t(b) - t(a)) / 864e5); }
  // Puzzle number N goes live on launchDate + (N - 1) days.
  function dateFor(p, settings) { return addDays(settings.launchDate, p.number - 1); }

  root.Blunder = { el, tex, rich, statement, localDate, addDays, daysBetween, dateFor };
})(window);
