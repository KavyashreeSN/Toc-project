"use strict";
const $ = s => document.querySelector(s);
const esc = s => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const vis = c => (c === " " ? "\u2423" : c);
const tag = (s, t) => `<span class="tag t-${s}">${(t || s).toUpperCase()}</span>`;

/* ---------- State machine ---------- */
const STATES = ["Idle", ...CATS.map(c => COMMANDS[c].state)];
let chatState = "Idle", pending = null;     // pending = { cat, step, data } while a conversation is running
function renderStates() { $("#states").innerHTML = STATES.map(s => `<div class="st ${s === chatState ? "on" : ""}">${s}</div>`).join(""); }
function setState(to, why) {
  if (to !== chatState) { const d = document.createElement("div"); d.textContent = `${chatState} \u2192 ${to}  (${why})`; $("#hist").prepend(d); }
  chatState = to; renderStates();
}

/* ---------- Chat ---------- */
function addMsg(who, html) {
  const m = document.createElement("div"); m.className = "m " + who;
  m.innerHTML = `<div class="bub"><span class="who">${who === "user" ? "YOU" : "BOT"}</span>${html}</div>`;
  $("#log").appendChild(m); $("#log").scrollTop = 1e6;
}
function runCommand(cat) {
  const c = COMMANDS[cat], f = FLOWS[cat];
  setState(c.state, c.label); pending = null;
  if (f) { pending = { cat, step: 0, data: {} }; addMsg("bot", `${tag("accepted")}<b>${c.label}</b><br>${f.steps[0].ask}`); }
  else addMsg("bot", `${tag("accepted")}<b>${c.label}</b><br>${c.reply}`);
}
/* Handle an answer to a question the bot asked; validated by the step's regex. */
function answer(text) {
  const f = FLOWS[pending.cat], st = f.steps[pending.step], v = normalize(text), ok = st.re.test(v);
  $("#result").innerHTML = `${tag(ok ? "accepted" : "invalid")}<br>Expected: <code>${esc(st.key)}</code><br>Regex: <code>${esc(st.re.source)}</code><br>`
    + `<span class="muted">${ok ? "Answer matched the pattern." : esc(st.err)}</span>`;
  if (!ok) return addMsg("bot", `${tag("invalid")}${st.err}`);
  pending.data[st.key] = v; pending.step++;
  if (pending.step < f.steps.length) addMsg("bot", f.steps[pending.step].ask);
  else { addMsg("bot", `${tag("accepted", "done")}${f.done(pending.data)}`); pending = null; setState("Idle", "flow complete"); }
}
function handle(text) {
  const a = analyze(text); if (a.status === "empty") return;
  addMsg("user", esc(text));
  if (a.status === "accepted") { runCommand(a.dfaCat); showResult(a); loadSim(text, true); }
  else if (pending) answer(text);
  else {
    showResult(a); loadSim(text, true);
    addMsg("bot", a.status === "incomplete" ? `${tag("incomplete")}That command is not finished. Try typing it fully, or press Tab for suggestions.`
                                          : `${tag("invalid")}Sorry, I did not recognise that. Type <b>help</b> to see what I can do.`);
  }
  $("#hint").innerHTML = "";
}
function showResult(a) {
  $("#result").innerHTML = `${tag(a.status)}<br>Normalized: <code>${esc(a.text)}</code><br>
    Regex: ${a.regexCat ? "matched <b>" + COMMANDS[a.regexCat].label + "</b>" : "no match"}<br>
    DFA: ${a.dfaCat ? "accepted <b>" + COMMANDS[a.dfaCat].label + "</b>" : "rejected"}<br><span class="muted">${esc(a.reason)}</span>`;
}
$("#form").addEventListener("submit", e => { e.preventDefault(); handle($("#msg").value); $("#msg").value = ""; });

/* Live typing: the DFA runs on every keystroke and suggests completions. */
let suggestions = [];
$("#msg").addEventListener("input", () => {
  const t = $("#msg").value; liveSim(t);
  const a = analyze(t); suggestions = [];
  if (a.status === "incomplete" || (a.status === "accepted" && false)) suggestions = completions(a.end).map(c => a.text + c).slice(0, 5);
  if (a.status === "empty" || !suggestions.length) $("#hint").innerHTML = a.status === "invalid" ? `${tag("invalid", "no command starts like this")}` : "";
  else $("#hint").innerHTML = suggestions.map(s => `<button type="button" class="chip">${esc(s)}</button>`).join("");
});
$("#msg").addEventListener("keydown", e => { if (e.key === "Tab" && suggestions.length) { e.preventDefault(); $("#msg").value = suggestions[0]; $("#msg").dispatchEvent(new Event("input")); } });
$("#hint").addEventListener("click", e => { if (e.target.classList.contains("chip")) { $("#msg").value = e.target.textContent; $("#msg").dispatchEvent(new Event("input")); $("#msg").focus(); } });
$("#chips").innerHTML = ["Book a ticket", "Check balance", "Show result", "Cancel order", "Track order", "Pay bill", "Contact support", "Help", "CHECK   MY BALANCE", "hello"]
  .map(s => `<button class="chip">${s}</button>`).join("");
$("#chips").addEventListener("click", e => { if (e.target.classList.contains("chip")) handle(e.target.textContent); });
addMsg("bot", "Online. Type <b>help</b> to see my commands, or just start typing.");

/* ---------- Automaton drawing ---------- */
const POS = layout(), R = 12;
function drawDFA() {
  const W = Math.max(...POS.map(p => p.x)) + 50, H = Math.max(...POS.map(p => p.y)) + 34;
  let svg = `<svg width="${W}" height="${H}"><defs><marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="#4a6688"/></marker></defs>`;
  DFA.states.forEach((s, a) => {
    for (const [ch, b] of Object.entries(s.next)) {
      const A = POS[a], B = POS[b], dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L;
      const x1 = A.x + ux * R, y1 = A.y + uy * R, x2 = B.x - ux * (R + 3), y2 = B.y - uy * (R + 3);
      svg += `<line id="e-${a}-${b}" class="edge" marker-end="url(#ar)" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`
          +  `<text class="el" x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 6}">${vis(ch)}</text>`;
    }
  });
  svg += `<line class="edge" marker-end="url(#ar)" x1="6" y1="${POS[0].y}" x2="${POS[0].x - R - 3}" y2="${POS[0].y}"/>`;
  DFA.states.forEach((s, i) => {
    const fin = s.cat !== null;
    svg += `<g id="n-${i}" class="node ${fin ? "final" : ""}"><circle class="out" cx="${POS[i].x}" cy="${POS[i].y}" r="${R}"/>`
        + (fin ? `<circle class="in" cx="${POS[i].x}" cy="${POS[i].y}" r="${R - 4}" stroke="#4ade80"/>` : "")
        + `<text x="${POS[i].x}" y="${POS[i].y}">q${i}</text></g>`;
  });
  $("#wrap").innerHTML = svg + "</svg>";
}

/* ---------- Simulation ---------- */
const sim = { chars: [], i: 0, cur: 0, trace: [], timer: null };
function loadSim(text, play) {
  stopSim(); $("#dfa-in").value = text;
  Object.assign(sim, { chars: [...normalize(text)], i: 0, cur: 0, trace: [] });
  renderSim(); if (play) playSim();
}
/* Jump straight to the end state (used while typing). */
function liveSim(text) {
  stopSim(); Object.assign(sim, { chars: [...normalize(text)], i: 0, cur: 0, trace: [] });
  for (const ch of sim.chars) { const to = delta(sim.cur, ch); sim.trace.push({ from: sim.cur, ch, to }); sim.cur = to; sim.i++; }
  renderSim(true);
}
function renderSim(live) {
  document.querySelectorAll(".node").forEach(n => n.classList.remove("active"));
  document.querySelectorAll(".edge").forEach(n => n.classList.remove("hot"));
  if (sim.cur !== "qd") {
    const n = $("#n-" + sim.cur); n.classList.add("active");
    const c = n.querySelector("circle"), w = $("#wrap");
    w.scrollTo({ left: +c.getAttribute("cx") - w.clientWidth / 2, top: +c.getAttribute("cy") - w.clientHeight / 2, behavior: "smooth" });
  }
  sim.trace.forEach(t => { if (t.to !== "qd") $("#e-" + t.from + "-" + t.to)?.classList.add("hot"); });
  const done = sim.i >= sim.chars.length && sim.chars.length > 0;
  const acc = done && sim.cur !== "qd" && DFA.states[sim.cur].cat !== null;
  $("#status").innerHTML = `STATE <code>${sname(sim.cur)}</code> &nbsp; READ ${sim.i}/${sim.chars.length}`
    + (done ? ` &nbsp; ${acc ? tag("accepted") + COMMANDS[DFA.states[sim.cur].cat].label : tag("invalid", "rejected")}` : "");
  $("#trace").innerHTML = sim.trace.map(t => `<span class="${t.to === "qd" ? "dead" : ""}">\u03b4(${sname(t.from)}, ${vis(t.ch)}) = ${sname(t.to)}</span>`).join("");
}
function stepSim() {
  if (sim.i >= sim.chars.length) return stopSim();
  const ch = sim.chars[sim.i], to = delta(sim.cur, ch);
  sim.trace.push({ from: sim.cur, ch, to }); sim.cur = to; sim.i++; renderSim();
  if (sim.i >= sim.chars.length) stopSim();
}
function stopSim() { clearInterval(sim.timer); sim.timer = null; }
function playSim() { if (sim.i >= sim.chars.length) loadSim($("#dfa-in").value, false); if (!sim.timer) sim.timer = setInterval(stepSim, 280); }
$("#load").onclick = () => loadSim($("#dfa-in").value, true);
$("#dfa-in").addEventListener("keydown", e => { if (e.key === "Enter") loadSim($("#dfa-in").value, true); });
$("#play").onclick = playSim; $("#pause").onclick = stopSim; $("#stepb").onclick = stepSim;
$("#reset").onclick = () => loadSim($("#dfa-in").value, false);

/* ---------- Pattern table ---------- */
$("#regex").innerHTML = `<table><tr><th>Command</th><th>Regular expression</th><th>Accepted phrases</th></tr>`
  + CATS.map(c => `<tr><td>${COMMANDS[c].label}</td><td><code>${esc(COMMANDS[c].regex.source)}</code></td><td>${COMMANDS[c].phrases.join(", ")}</td></tr>`).join("") + `</table>`;

drawDFA(); renderStates(); loadSim("", false);

