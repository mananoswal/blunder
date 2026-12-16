#!/usr/bin/env node
// Checks puzzles.json, rules.json and settings.json before publishing.
// Usage: node check-puzzles.js [--min-days-left N]
// --min-days-left N also fails when fewer than N days of puzzles remain after today.
const fs = require("fs"), path = require("path");
const { validateAll } = require("./validate.js");

const args = process.argv.slice(2);
const i = args.indexOf("--min-days-left");
const minDaysLeft = i >= 0 ? parseInt(args[i + 1], 10) || 0 : 0;

function read(name) {
  const file = path.join(__dirname, name);
  try { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, "")); }
  catch (e) { console.log("FAIL: " + name + " is missing or not valid JSON: " + e.message); process.exit(1); }
}
const d = new Date();
const today = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const r = validateAll(read("puzzles.json"), read("rules.json"), read("settings.json"), { today, minDaysLeft });

r.warnings.forEach(w => console.log("WARN: " + w));
r.errors.forEach(e => console.log("FAIL: " + e));
if (r.errors.length) process.exit(1);
const s = r.summary;
console.log(s ? "OK: " + s.count + " puzzles, scheduled " + s.first + " to " + s.last + " (" + s.daysLeft + " days of puzzles left after today)." : "OK: no puzzles yet.");
