"use strict";
/* Commands, regexes, conversation flows, DFA construction and simulation (no DOM code). */

const cap = s => s.replace(/\b\w/g, c => c.toUpperCase());

/* Each command has a hand-written REGEX and a list of PHRASES. The DFA is built from the phrases;
   the regex checks the same input independently. */
const COMMANDS = {
  book:    { label: "Book a ticket",   state: "Booking ticket",   regex: /^book (a )?ticket$/,           phrases: ["book a ticket", "book ticket"] },
  balance: { label: "Check balance",   state: "Checking balance", regex: /^check (my )?balance$/,         phrases: ["check balance", "check my balance"],
             reply: "Your account balance is Rs. 24,580.00." },
  result:  { label: "Show result",     state: "Showing result",   regex: /^show (my )?result$/,          phrases: ["show result", "show my result"],
             reply: "Latest result: Semester 4, SGPA 8.4 (Pass)." },
  cancel:  { label: "Cancel order",    state: "Cancelling order", regex: /^cancel (my )?order$/,         phrases: ["cancel order", "cancel my order"] },
  track:   { label: "Track order",     state: "Tracking order",   regex: /^track (my )?order$/,          phrases: ["track order", "track my order"] },
  pay:     { label: "Pay bill",        state: "Paying bill",      regex: /^pay (my )?bill$/,             phrases: ["pay bill", "pay my bill"] },
  support: { label: "Contact support", state: "Support",          regex: /^(contact|talk to) support$/,  phrases: ["contact support", "talk to support"],
             reply: "Support is available 9 AM - 6 PM. Ticket #S-2041 has been raised." },
  help:    { label: "Help",            state: "Help",             regex: /^(show )?help$/,               phrases: ["help", "show help"],
             reply: "I can: book a ticket, check balance, show result, cancel order, track order, pay bill, contact support." }
};
const CATS = Object.keys(COMMANDS);

/* Multi-step conversations. Each answer is validated with a regular expression. */
const FLOWS = {
  book: { steps: [
      { key: "to", ask: "Where would you like to travel?", re: /^[a-z ]{2,30}$/, err: "Please enter a city name (letters only)." },
      { key: "date", ask: "Travel date? Use DD/MM/YYYY.", re: /^(0?[1-9]|[12]\d|3[01])[\/-](0?[1-9]|1[0-2])[\/-]\d{4}$/, err: "Use the format DD/MM/YYYY, e.g. 25/12/2026." }],
    done: d => `Ticket booked to ${cap(d.to)} on ${d.date}. Reference TK${Math.floor(1000 + Math.random() * 9000)}.` },
  cancel: { steps: [{ key: "ok", ask: "Cancel your latest order? Reply yes or no.", re: /^(yes|y|no|n)$/, err: "Please reply yes or no." }],
    done: d => /^y/.test(d.ok) ? "Order cancelled. Refund in 3-5 days." : "Okay, your order is kept." },
  track: { steps: [{ key: "id", ask: "Enter your order ID (format ORD1234).", re: /^ord\d{4}$/, err: "Order IDs look like ORD1234." }],
    done: d => `Order ${d.id.toUpperCase()} is out for delivery. ETA: tomorrow.` },
  pay: { steps: [{ key: "amt", ask: "How much would you like to pay (Rs.)?", re: /^\d{1,6}(\.\d{1,2})?$/, err: "Enter an amount like 500 or 499.50." }],
    done: d => `Payment of Rs. ${d.amt} received. Thank you.` }
};

const normalize = s => s.toLowerCase().trim().replace(/\s+/g, " ");

/* DFA built as a prefix tree: state 0 = q0, states[s].next[ch] = next state, states[s].cat = command if final. */
const DFA = { states: [{ next: {}, cat: null }] };
for (const cat of CATS) for (const phrase of COMMANDS[cat].phrases) {
  let s = 0;
  for (const ch of phrase) {
    if (!(ch in DFA.states[s].next)) { DFA.states.push({ next: {}, cat: null }); DFA.states[s].next[ch] = DFA.states.length - 1; }
    s = DFA.states[s].next[ch];
  }
  DFA.states[s].cat = cat;
}
function delta(s, ch) { return s === "qd" ? "qd" : (DFA.states[s].next[ch] ?? "qd"); }
const sname = s => (s === "qd" ? "qd" : "q" + s);

/* Everything that can still be typed after reaching state s (used for autocomplete). */
function completions(s) {
  const out = [];
  (function go(n, str) {
    const st = DFA.states[n]; if (st.cat && str) out.push(str);
    for (const [c, m] of Object.entries(st.next)) go(m, str + c);
  })(s, "");
  return out;
}

/* Tidy-tree layout for drawing. */
function layout() {
  let leaf = 0; const pos = [];
  (function go(s, d) {
    const kids = Object.values(DFA.states[s].next); let y;
    if (!kids.length) y = leaf++; else { const ys = kids.map(k => go(k, d + 1)); y = (ys[0] + ys[ys.length - 1]) / 2; }
    pos[s] = { x: 44 + d * 54, y: 28 + y * 36 }; return y;
  })(0, 0);
  return pos;
}

/* Classify input with the DFA, cross-checked by the regexes. */
function analyze(raw) {
  const text = normalize(raw);
  if (!text) return { status: "empty" };
  let s = 0; const trace = []; let deadAt = -1;
  [...text].forEach((ch, i) => { const t = delta(s, ch); trace.push({ from: s, ch, to: t }); if (t === "qd" && deadAt < 0) deadAt = i; s = t; });
  const dfaCat = s !== "qd" ? DFA.states[s].cat : null;
  const regexCat = CATS.find(c => COMMANDS[c].regex.test(text)) || null;
  const base = { text, dfaCat, regexCat, trace, end: s };
  if (dfaCat) return { ...base, status: "accepted", reason: `DFA finished in final state ${sname(s)} (${COMMANDS[dfaCat].label}).` };
  if (s !== "qd") return { ...base, status: "incomplete", reason: `Input ended in non-final state ${sname(s)}: the command is incomplete.` };
  const t = trace[deadAt];
  return { ...base, status: "invalid", reason: `No transition from ${sname(t.from)} on "${t.ch}": the DFA went to the dead state.` };
}