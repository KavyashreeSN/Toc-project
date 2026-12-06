"use strict";
const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const tag = (status, label) => `<span class="tag t-${status}">${esc(label || status).toUpperCase()}</span>`;
let sessionId = null;
let chatInFlight = false;

function addMsg(who, html) {
  const message = document.createElement("div");
  message.className = `m ${who}`;
  message.innerHTML = `<div class="bub"><span class="who">${who === "user" ? "YOU" : "BOT"}</span>${html}</div>`;
  $("#log").appendChild(message);
  $("#log").scrollTop = 1e6;
}

function renderStates(state) {
  const states = ["Idle", ...CATS.map(c => COMMANDS[c].state)];
  $("#states").innerHTML = states.map(name => `<div class="st ${name === state ? "on" : ""}">${esc(name)}</div>`).join("");
}

function showRecognition(recognition, currentState) {
  if (!recognition || !Array.isArray(recognition.regexMatches) ||
    typeof recognition.regexEvaluated !== "boolean" ||
    typeof recognition.aiStatus !== "string" ||
    !(recognition.contextState === null || typeof recognition.contextState === "string") ||
    typeof recognition.flowActive !== "boolean" ||
    !recognition.dfa || typeof recognition.dfa.processed !== "boolean" ||
    typeof recognition.dfa.accepted !== "boolean" ||
    typeof recognition.dfa.finalState !== "string" ||
    !Array.isArray(recognition.dfa.trace)) {
    throw new TypeError("The chat response contains an invalid recognition result.");
  }
  const regexText = recognition.regexMatches.length
    ? recognition.regexMatches.map(match => `${match.name} (${match.pattern})`).join(", ")
    : recognition.regexEvaluated ? "No regex match" : "Not evaluated for conversation follow-up";
  const aiText = recognition.ai
    ? `${recognition.ai.intent} (${Math.round((recognition.ai.confidence || 0) * 100)}%)`
    : ({
      skipped_regex_match: "Skipped: Regex matched",
      skipped_follow_up: "Skipped: answering an active conversation",
      not_configured: "Not configured",
      timeout: "Timed out",
      overloaded: "Service overloaded",
      rate_limited: "Rate limited",
      service_unavailable: "Service unavailable",
      invalid_api_key: "Invalid API key",
      permission_denied: "Permission denied",
      unsupported_model: "Unsupported model",
      invalid_request: "Request rejected",
      network_error: "Network unavailable",
      invalid_response: "Invalid AI response",
      unrecognized: "No intent returned"
    }[recognition.aiStatus] || "Not used");
  const dfa = recognition.dfa;
  $("#comparison").innerHTML =
    `<div><b>Original input:</b> ${esc(recognition.original)}</div>
     <div><b>Regex:</b> ${esc(regexText)}</div>
     <div><b>Gemini:</b> ${esc(aiText)}</div>
     <div><b>Normalized command:</b> <code>${esc(recognition.canonical)}</code></div>
     <div><b>DFA:</b> ${dfa.processed ? `${dfa.accepted ? "Accepted" : "Rejected"} in <code>${esc(dfa.finalState)}</code>` : `Not run (${esc(recognition.contextState || currentState)} conversation flow)`}</div>`;
  if (!dfa.processed) {
    const flowState = recognition.contextState || currentState;
    $("#result").innerHTML = `${tag("typing", recognition.flowActive ? "follow-up" : "flow complete")}<br>Answer handled by <b>${esc(flowState)}</b> flow.`;
    $("#trace").innerHTML = "";
    $("#status").innerHTML = `${recognition.flowActive ? "ACTIVE FLOW" : "FLOW COMPLETE"} <code>${esc(flowState)}</code> &nbsp; DFA not run`;
    $("#wrap").innerHTML = `<p class="muted small">${recognition.flowActive ? "Command recognition is paused while this conversation flow collects its answer." : "This input completed a conversation follow-up; it was not treated as a command."}</p>`;
    return;
  }
  $("#result").innerHTML =
    `${tag(dfa.accepted ? "accepted" : "invalid")}<br>
     DFA state: <code>${esc(dfa.finalState)}</code><br>
     Valid transitions: ${dfa.trace.filter(step => step.valid).length}/${dfa.trace.length}`;
  $("#trace").innerHTML = dfa.trace.map(step =>
    `<span class="${step.valid ? "" : "dead"}">\u03b4(${esc(step.from)}, ${esc(step.symbol)}) = ${esc(step.to)}</span>`
  ).join("");
  $("#status").innerHTML = `STATE <code>${esc(dfa.finalState)}</code> &nbsp; READ ${dfa.trace.length} symbols`;
  const states = ["q0"];
  dfa.trace.forEach(step => { if (step.valid && !states.includes(step.to)) states.push(step.to); });
  if (!states.includes("qd") && dfa.finalState === "qd") states.push("qd");
  const width = Math.max(360, states.length * 70 + 40);
  $("#wrap").innerHTML = `<svg width="${width}" height="100" aria-label="DFA transition visualization">
    ${states.map((state, index) => `
      <circle cx="${50 + index * 70}" cy="50" r="20"
        fill="${state === dfa.finalState ? "#22d3ee" : "#0b1a2b"}"
        stroke="${state === dfa.finalState ? "#4ade80" : "#3a5473"}" stroke-width="3"/>
      <text x="${50 + index * 70}" y="54" text-anchor="middle" fill="#d7e3f4">${esc(state)}</text>`).join("")}
    ${dfa.trace.filter(step => step.valid).map((step, index) => `
      <line x1="${70 + index * 70}" y1="50" x2="${120 + index * 70}" y2="50"
        stroke="#22d3ee" stroke-width="2" marker-end="url(#arrow)"/>
      <text x="${95 + index * 70}" y="38" text-anchor="middle" fill="#22d3ee">${esc(step.symbol)}</text>`).join("")}
  </svg>`;
}

async function refreshAnalytics() {
  try {
    const data = await CommandFlowAPI.analytics();
    $("#analytics").innerHTML =
      `<div class="metric"><b>${data.total}</b><span>Total</span></div>
       <div class="metric"><b>${data.regexRecognized}</b><span>Regex</span></div>
       <div class="metric"><b>${data.aiAssisted}</b><span>AI-assisted</span></div>
       <div class="metric"><b>${data.dfaAccepted}</b><span>DFA accepted</span></div>
       <div class="metric"><b>${data.rejected}</b><span>Rejected</span></div>
       <div class="frequent">${data.frequentCommands.slice(0, 5).map(item => `<code>${esc(item.command)}: ${item.count}</code>`).join(" ")}</div>`;
  } catch (error) {
    $("#analytics").textContent = error.message;
  }
}

async function handle(text) {
  const input = text.trim();
  if (!input || chatInFlight) return;
  chatInFlight = true;
  $("#msg").disabled = true;
  $("#form button").disabled = true;
  $$("#chips button").forEach(button => { button.disabled = true; });
  $("#reset-session").disabled = true;
  addMsg("user", esc(input));
  try {
    const result = await CommandFlowAPI.chat(sessionId, input);
    sessionId = result.sessionId;
    addMsg("bot", esc(result.response));
    renderStates(result.currentState);
    showRecognition(result.recognition, result.currentState);
    $("#hint").innerHTML = "";
    await refreshAnalytics();
  } catch (error) {
    console.error("[CommandFlow] Could not process chat response", { message: error.message });
    addMsg("bot", `${tag("invalid")}${esc(error.message)}`);
  } finally {
    chatInFlight = false;
    $("#msg").disabled = false;
    $("#form button").disabled = false;
    $$("#chips button").forEach(button => { button.disabled = false; });
    $("#reset-session").disabled = false;
    $("#msg").focus();
  }
}

$("#form").addEventListener("submit", event => {
  event.preventDefault();
  if (chatInFlight) return;
  handle($("#msg").value);
  $("#msg").value = "";
});

$("#msg").addEventListener("input", () => {
  $("#hint").innerHTML = "";
});

$("#hint").addEventListener("click", event => {
  if (event.target.classList.contains("chip")) {
    $("#msg").value = event.target.textContent;
    $("#msg").dispatchEvent(new Event("input"));
    $("#msg").focus();
  }
});

$("#chips").innerHTML = [
  "Book a ticket", "Check balance", "Show result", "Cancel order",
  "Track order", "Pay bill", "Contact support", "Help",
  "How much cash is left in my account?", "I need to track my package."
].map(command => `<button class="chip">${esc(command)}</button>`).join("");
$("#chips").addEventListener("click", event => {
  if (event.target.classList.contains("chip")) handle(event.target.textContent);
});

$("#regex-test").addEventListener("click", async () => {
  try {
    const result = await CommandFlowAPI.testRegex($("#regex-pattern").value, $("#regex-text").value);
    $("#regex-output").innerHTML =
      `${tag(result.matched ? "accepted" : "invalid", result.matched ? "matched" : "no match")}
       <br>Pattern: <code>${esc(result.pattern)}</code>
       ${result.match ? `<br>Match: <code>${esc(result.match)}</code>` : ""}`;
  } catch (error) {
    $("#regex-output").innerHTML = `${tag("invalid")}<code>${esc(error.message)}</code>`;
  }
});

$("#reset-session").addEventListener("click", async () => {
  try {
    const result = await CommandFlowAPI.resetSession(sessionId);
    sessionId = result.sessionId;
    $("#log").innerHTML = "";
    addMsg("bot", "Conversation reset. Type <b>help</b> to see available commands.");
    renderStates("Idle");
  } catch (error) {
    addMsg("bot", `${tag("invalid")}${esc(error.message)}`);
  }
});

async function initialize() {
  const result = await CommandFlowAPI.createSession();
  sessionId = result.sessionId;
  renderStates("Idle");
  addMsg("bot", "Online. Type <b>help</b> or describe a command in natural language.");
  refreshAnalytics();
}

initialize();
