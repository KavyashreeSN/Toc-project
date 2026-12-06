import express from "express";
import crypto from "node:crypto";
import { COMMANDS, normalize, recognizeInput } from "../services/engine.js";
import { getSession, saveSession, recordAnalytics } from "../services/store.js";

const router = express.Router();
const inFlightSessions = new Set();
const bookingCities = /^[a-z][a-z ]{1,29}$/i;
const datePattern = /^(0?[1-9]|[12]\d|3[01])[/-](0?[1-9]|1[0-2])[/-]\d{4}$/;
const orders = {
  ORD1234: { status: "Out for delivery", eta: "Tomorrow" },
  ORD5678: { status: "Delivered", eta: "Delivered yesterday" }
};

function botMessage(text) { return { role: "bot", content: text }; }
function userMessage(text) { return { role: "user", content: text }; }

function geminiFailureMessage(code) {
  const messages = {
    timeout: "The AI service took too long to respond. Please retry or rephrase your request.",
    overloaded: "The AI service is temporarily overloaded. Please retry shortly or use a supported command.",
    rate_limited: "The AI service is receiving too many requests. Please retry shortly or use a supported command.",
    service_unavailable: "The AI service is temporarily unavailable. Please retry or use a supported command.",
    invalid_api_key: "AI recognition is not configured correctly. Please contact the administrator or use a supported command.",
    permission_denied: "AI recognition is not authorized. Please contact the administrator or use a supported command.",
    unsupported_model: "AI recognition is temporarily misconfigured. Please contact the administrator or use a supported command.",
    invalid_request: "The AI service rejected the recognition request. Please contact the administrator or use a supported command.",
    network_error: "The AI service could not be reached. Please check your connection and retry, or use a supported command.",
    invalid_response: "The AI service returned an unusable response. Please retry or use a supported command.",
    not_configured: "AI recognition is not configured. Please use a supported command or contact the administrator."
  };
  return messages[code] || null;
}

router.post("/session", async (req, res) => {
  const sessionId = req.body?.sessionId || crypto.randomUUID();
  const session = await getSession(sessionId);
  res.json({ sessionId, currentState: session.currentState, messages: session.messages });
});

router.post("/reset", async (req, res) => {
  const sessionId = typeof req.body?.sessionId === "string" ? req.body.sessionId : crypto.randomUUID();
  const session = await getSession(sessionId);
  session.messages = [];
  session.pendingFlow = null;
  session.currentState = "Idle";
  await saveSession(session);
  res.json({ sessionId, currentState: "Idle", messages: [] });
});

router.post("/message", async (req, res) => {
  const input = typeof req.body?.input === "string" ? req.body.input.slice(0, 500) : "";
  if (!input.trim()) return res.status(400).json({ error: "Input is required" });
  const sessionId = typeof req.body?.sessionId === "string" ? req.body.sessionId : crypto.randomUUID();
  if (inFlightSessions.has(sessionId)) {
    return res.status(409).json({
      error: "This conversation is already processing a message. Please wait and try again.",
      code: "SESSION_TURN_IN_PROGRESS"
    });
  }
  inFlightSessions.add(sessionId);
  try {
  const session = await getSession(sessionId);
  const recognition = await recognizeInput(input, {
    allowGemini: !session.pendingFlow,
    mode: session.pendingFlow ? "follow_up" : "command"
  });
  if (session.pendingFlow) recognition.contextState = session.currentState;
  console.info("[chat] recognition complete", {
    session: sessionId.slice(0, 8),
    mode: recognition.mode,
    source: recognition.source,
    regexMatchCount: recognition.regexMatches.length,
    aiUsed: Boolean(recognition.ai),
    dfaAccepted: recognition.dfa.accepted,
    transitionCount: recognition.dfa.trace.length
  });
  session.messages.push(userMessage(input));

  if (session.pendingFlow) {
    const flow = session.pendingFlow;
    const text = normalize(input);
    let valid = false, response;

    if (flow.type === "book") {
      if (!flow.origin) {
        valid = bookingCities.test(text);
        if (valid) { flow.origin = text; response = "Where would you like to go?"; }
        else response = "Please enter a valid departure city using letters only.";
      } else if (!flow.destination) {
        valid = bookingCities.test(text);
        if (valid) { flow.destination = text; response = "What is the travel date? Use DD/MM/YYYY."; }
        else response = "Please enter a valid destination city using letters only.";
      } else {
        valid = datePattern.test(text);
        if (valid) {
          const reference = `TK${Math.floor(1000 + Math.random() * 9000)}`;
          response = `Ticket booked from ${flow.origin} to ${flow.destination} on ${text}. Reference ${reference}.`;
        } else response = "Please use the format DD/MM/YYYY, for example 25/12/2026.";
      }
    } else if (flow.type === "track") {
      valid = /^ord\d{4}$/i.test(text);
      if (valid) {
        const order = orders[text.toUpperUpper ? text.toUpperUpper() : text.toUpperCase()];
        response = order ? `Order ${text.toUpperCase()} is ${order.status}. ETA: ${order.eta}.` : `Order ${text.toUpperCase()} was not found in the demo database.`;
      } else response = "Enter an order ID in the format ORD1234.";
    } else if (flow.type === "cancel") {
      valid = /^(yes|y|no|n)$/i.test(text);
      response = /^y/i.test(text) ? "Demo order cancelled. Refund: 3-5 business days." : "The demo order was kept.";
    } else if (flow.type === "pay") {
      valid = /^\d{1,6}(?:\.\d{1,2})?$/.test(text);
      response = valid ? `Payment of Rs. ${text} was recorded as a simulated transaction.` : "Enter an amount like 500 or 499.50.";
    }

    if (valid && (flow.type === "cancel" || flow.type === "pay" ||
      (flow.type === "track") || (flow.type === "book" && flow.destination && datePattern.test(text)))) {
      session.pendingFlow = null;
      session.currentState = "Idle";
    } else if (valid) {
      session.pendingFlow = flow;
    }
    if (typeof session.markModified === "function") session.markModified("pendingFlow");
    recognition.flowActive = Boolean(session.pendingFlow);
    session.messages.push(botMessage(response));
    await saveSession(session);
    return res.json({
      sessionId,
      response,
      currentState: session.currentState,
      recognition,
      messages: session.messages
    });
  }

  let response;
  if (recognition.dfa.accepted) {
    const command = COMMANDS[recognition.dfa.acceptingCommand];
    session.currentState = command.state;
    if (command.id === "BOOK_TICKET") {
      session.pendingFlow = { type: "book", origin: null, destination: null };
      response = "Where would you like to travel from?";
    } else if (command.id === "TRACK_ORDER") {
      session.pendingFlow = { type: "track" };
      response = "Enter your order ID in the format ORD1234.";
    } else if (command.id === "CANCEL_ORDER") {
      session.pendingFlow = { type: "cancel" };
      response = "Cancel your latest demo order? Reply yes or no.";
    } else if (command.id === "PAY_BILL") {
      session.pendingFlow = { type: "pay" };
      response = "How much would you like to pay (Rs.)?";
    } else if (command.id === "CHECK_BALANCE") {
      response = "Demo account balance: Rs. 24,580.00.";
    } else if (command.id === "SHOW_RESULT") {
      response = "Latest demo result: Semester 4, SGPA 8.4 (Pass).";
    } else if (command.id === "CONTACT_SUPPORT") {
      response = "Support is available 9 AM - 6 PM. Demo ticket #S-2041 has been raised.";
    } else {
      response = "Available commands: book a ticket, check balance, show result, cancel order, track order, pay bill, contact support.";
    }
  } else {
    response = recognition.geminiError
      ? geminiFailureMessage(recognition.geminiError.code) || "AI recognition failed. Please retry or use a supported command."
      : recognition.ai
      ? "I could not safely validate that request through Regex and the DFA. Try a supported command or ask for help."
      : "Sorry, I did not recognise that. Try help or type a quick command.";
  }

  session.messages.push(botMessage(response));
  await saveSession(session);
  await recordAnalytics({
    input,
    normalizedInput: recognition.canonical,
    regexRecognized: Boolean(recognition.regexMatches.length),
    aiRecognized: Boolean(recognition.ai),
    dfaAccepted: recognition.dfa.accepted,
    finalCommand: recognition.commandId,
    source: recognition.source
  });
  res.json({
    sessionId,
    response,
    currentState: session.currentState,
    recognition,
    messages: session.messages
  });
  } finally {
    inFlightSessions.delete(sessionId);
  }
});

export default router;
