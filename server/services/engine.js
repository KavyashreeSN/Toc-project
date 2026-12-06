import { GoogleGenAI } from "@google/genai";

export const normalize = value => String(value || "").toLowerCase().trim().replace(/\s+/g, " ");

export const COMMANDS = {
  BOOK_TICKET: {
    id: "BOOK_TICKET", name: "Book a ticket", state: "Booking ticket",
    patterns: [/^book (?:a )?ticket$/, /^(?:i want to |i need to )?(?:book|reserve) (?:a )?(?:ticket|journey|trip)$/],
    canonical: "book a ticket",
    phrases: ["book a ticket", "book ticket", "i want to book a journey"]
  },
  CHECK_BALANCE: {
    id: "CHECK_BALANCE", name: "Check balance", state: "Checking balance",
    patterns: [/^check (?:my )?balance$/, /^how much (?:money|cash) (?:do i have|is left)$/, /^(?:tell me|show) (?:my )?(?:current )?balance$/],
    canonical: "check balance",
    phrases: ["check balance", "check my balance", "how much money do i have"]
  },
  SHOW_RESULT: {
    id: "SHOW_RESULT", name: "Show result", state: "Showing result",
    patterns: [/^show (?:my )?result$/, /^what is my (?:exam )?result$/],
    canonical: "show result", phrases: ["show result", "show my result"]
  },
  CANCEL_ORDER: {
    id: "CANCEL_ORDER", name: "Cancel order", state: "Cancelling order",
    patterns: [/^cancel (?:my )?order$/, /^(?:please )?cancel (?:my )?(?:latest )?order$/],
    canonical: "cancel order", phrases: ["cancel order", "cancel my order"]
  },
  TRACK_ORDER: {
    id: "TRACK_ORDER", name: "Track order", state: "Tracking order",
    patterns: [/^track (?:my )?order$/, /^(?:where is|track) (?:my )?(?:package|parcel|order)$/],
    canonical: "track order", phrases: ["track order", "track my order"]
  },
  PAY_BILL: {
    id: "PAY_BILL", name: "Pay bill", state: "Paying bill",
    patterns: [/^pay (?:my )?bill$/, /^(?:i want to )?pay (?:a )?(?:my )?bill$/],
    canonical: "pay bill", phrases: ["pay bill", "pay my bill"]
  },
  CONTACT_SUPPORT: {
    id: "CONTACT_SUPPORT", name: "Contact support", state: "Support",
    patterns: [/^(?:contact|talk to) support$/, /^i need (?:customer )?support$/, /^speak to (?:a )?(?:person|support)$/],
    canonical: "contact support", phrases: ["contact support", "talk to support"]
  },
  SHOW_HELP: {
    id: "SHOW_HELP", name: "Help", state: "Help",
    patterns: [/^(?:show )?help$/, /^what (?:can you do|commands are available)$/],
    canonical: "help", phrases: ["help", "show help"]
  }
};

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const GEMINI_ATTEMPT_TIMEOUT_MS = 10_000;
const GEMINI_TOTAL_TIMEOUT_MS = 34_000;
const GEMINI_MAX_ATTEMPTS = 3;
const GEMINI_INTENT_SCHEMA = {
  type: "object",
  properties: {
    intent: { type: "string", enum: [...Object.keys(COMMANDS), "UNKNOWN"] },
    confidence: { type: "number" },
    entities: { type: "object" },
    normalizedCommand: { type: "string" }
  },
  required: ["intent", "confidence", "entities", "normalizedCommand"]
};

export function regexRecognize(text) {
  const matches = [];
  for (const command of Object.values(COMMANDS)) {
    for (const pattern of command.patterns) {
      const copy = new RegExp(pattern.source, "i");
      if (copy.test(text)) matches.push({ id: command.id, name: command.name, pattern: pattern.source });
    }
  }
  return matches;
}

export function buildDfa() {
  const states = [{ next: {}, accepting: null }];
  for (const command of Object.values(COMMANDS)) {
    for (const phrase of command.phrases) {
      let state = 0;
      for (const char of normalize(phrase)) {
        if (!(char in states[state].next)) {
          states.push({ next: {}, accepting: null });
          states[state].next[char] = states.length - 1;
        }
        state = states[state].next[char];
      }
      states[state].accepting = command.id;
    }
  }
  return states;
}

const COMMAND_DFA = buildDfa();

export function runDfa(states, text) {
  let state = 0;
  const trace = [];
  for (const char of normalize(text)) {
    const next = state === "qd" ? "qd" : (states[state].next[char] ?? "qd");
    trace.push({ from: state === "qd" ? "qd" : `q${state}`, symbol: char === " " ? "\u2423" : char,
      to: next === "qd" ? "qd" : `q${next}`, valid: next !== "qd" });
    state = next;
  }
  return {
    processed: true,
    accepted: state !== "qd" && Boolean(states[state]?.accepting),
    acceptingCommand: state !== "qd" ? states[state]?.accepting : null,
    finalState: state === "qd" ? "qd" : `q${state}`,
    trace
  };
}

export class GeminiRecognitionError extends Error {
  constructor(code, status = null, attempts = 1, cause) {
    super(`Gemini recognition failed: ${code}`, { cause });
    this.name = "GeminiRecognitionError";
    this.code = code;
    this.status = status;
    this.attempts = attempts;
  }
}

function responseHeader(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === "function") return headers.get(name);
  const key = Object.keys(headers).find(header => header.toLowerCase() === name.toLowerCase());
  return key ? String(headers[key]) : null;
}

export function parseRetryAfter(headers, now = Date.now()) {
  const value = responseHeader(headers, "retry-after")?.trim();
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : null;
}

export function classifyGeminiError(error, timedOut = false) {
  const statusValue = Number(error?.status ?? error?.statusCode ?? error?.response?.status);
  const status = Number.isInteger(statusValue) ? statusValue : null;
  const message = String(error?.message || "");
  const name = String(error?.name || "");

  if (timedOut || status === 408 || status === 504 || /timed?\s*out|deadline exceeded/i.test(message) || /timeout/i.test(name)) {
    return { code: "timeout", status, retryable: true };
  }
  if (status === 429) return { code: "rate_limited", status, retryable: true };
  if (status === 529) return { code: "overloaded", status, retryable: true };
  if ([500, 502, 503].includes(status)) return { code: "service_unavailable", status, retryable: true };
  if (status === 401 || /api[\s_-]*key.{0,30}(invalid|not valid|expired)/i.test(message)) {
    return { code: "invalid_api_key", status, retryable: false };
  }
  if (status === 403) return { code: "permission_denied", status, retryable: false };
  if (status === 404 || /model.{0,40}(not found|unsupported|not available)/i.test(message)) {
    return { code: "unsupported_model", status, retryable: false };
  }
  if (status === 400 || status === 422) return { code: "invalid_request", status, retryable: false };
  if (error?.code === "invalid_response") return { code: "invalid_response", status, retryable: false };
  if (name === "APIConnectionError" || name === "APIConnectionTimeoutError" ||
    error instanceof TypeError || /network|fetch failed|econn|enotfound|eai_again|socket/i.test(message)) {
    return { code: "network_error", status, retryable: true };
  }
  return { code: "unknown_error", status, retryable: false };
}

export async function retryGeminiRequest(operation, {
  attemptTimeoutMs = GEMINI_ATTEMPT_TIMEOUT_MS,
  totalTimeoutMs = GEMINI_TOTAL_TIMEOUT_MS,
  maxAttempts = GEMINI_MAX_ATTEMPTS,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  random = Math.random,
  now = Date.now
} = {}) {
  const startedAt = now();
  let finalFailure = { code: "timeout", status: null };

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const remainingMs = totalTimeoutMs - (now() - startedAt);
    if (remainingMs <= 0) break;
    const timeoutMs = Math.min(attemptTimeoutMs, remainingMs);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new Error("Gemini attempt timed out")), timeoutMs);
    const attemptStartedAt = now();

    try {
      const response = await operation({ signal: controller.signal, timeoutMs, attempt });
      const status = response?.sdkHttpResponse?.responseInternal?.status ??
        response?.sdkHttpResponse?.statusCode ?? "2xx";
      console.info("[Gemini] request succeeded", {
        attempts: attempt,
        retryCount: attempt - 1,
        latencyMs: Math.max(0, now() - startedAt),
        status
      });
      return response;
    } catch (error) {
      const failure = classifyGeminiError(error, controller.signal.aborted);
      finalFailure = failure;
      const retryAfterMs = parseRetryAfter(error?.headers, now());
      const baseDelayMs = 1000 * (2 ** (attempt - 1));
      const jitteredDelayMs = Math.round(baseDelayMs * (0.8 + random() * 0.4));
      const delayMs = Math.max(jitteredDelayMs, retryAfterMs || 0);
      const remainingAfterAttempt = totalTimeoutMs - (now() - startedAt);
      const canRetry = failure.retryable && attempt < maxAttempts && delayMs < remainingAfterAttempt;

      console.warn("[Gemini] attempt failed", {
        attempt,
        retryCount: attempt - 1,
        attemptLatencyMs: Math.max(0, now() - attemptStartedAt),
        latencyMs: Math.max(0, now() - startedAt),
        status: failure.status,
        failureReason: failure.code,
        retrying: canRetry,
        retryDelayMs: canRetry ? delayMs : undefined
      });

      if (!canRetry) throw new GeminiRecognitionError(failure.code, failure.status, attempt, error);
      await sleep(delayMs);
    } finally {
      clearTimeout(timeout);
    }
  }

  throw new GeminiRecognitionError(finalFailure.code, finalFailure.status, maxAttempts);
}

export async function recognizeInput(input, { allowGemini = true, mode = "command", interpret = geminiRecognize } = {}) {
  const original = String(input || "").slice(0, 500);
  const normalized = normalize(original);
  if (mode === "follow_up") {
    return {
      mode,
      original,
      normalized,
      canonical: normalized,
      regexEvaluated: false,
      regexMatches: [],
      ai: null,
      aiStatus: "skipped_follow_up",
      dfa: { processed: false, accepted: false, acceptingCommand: null, finalState: "not_run", trace: [] },
      commandId: null,
      source: "conversation",
      contextState: null,
      flowActive: false
    };
  }
  const regexMatches = regexRecognize(normalized);
  const regexCommandIds = [...new Set(regexMatches.map(match => match.id))];
  const regexAmbiguous = regexCommandIds.length > 1;
  const shouldUseGemini = (!regexMatches.length || regexAmbiguous) && allowGemini && Boolean(normalized);
  let ai = null;
  let geminiError = null;
  if (shouldUseGemini) console.info("[recognition] Gemini fallback started", { inputLength: original.length });
  if (shouldUseGemini && interpret === geminiRecognize && !process.env.GEMINI_API_KEY) {
    geminiError = { code: "not_configured", status: null };
  } else if (shouldUseGemini) {
    try {
      ai = await interpret(original);
    } catch (error) {
      const failure = classifyGeminiError(error);
      geminiError = { code: failure.code, status: failure.status };
      console.warn("[recognition] Gemini fallback failed", geminiError);
    }
  }
  if (shouldUseGemini) console.info("[recognition] Gemini fallback finished", { recognized: Boolean(ai?.intent) });
  const aiCommand = ai?.intent && Object.prototype.hasOwnProperty.call(COMMANDS, ai.intent) ? ai.intent : null;
  const commandId = (!regexAmbiguous && regexCommandIds[0]) || aiCommand;
  const canonical = commandId ? COMMANDS[commandId].canonical : normalized;
  const dfa = runDfa(COMMAND_DFA, canonical);

  return {
    mode,
    original,
    normalized,
    canonical,
    regexEvaluated: true,
    regexMatches,
    ai,
    aiStatus: !shouldUseGemini
      ? regexMatches.length ? "skipped_regex_match" : "not_configured"
      : aiCommand ? "recognized" : geminiError?.code || "unrecognized",
    geminiError,
    dfa,
    commandId: dfa.accepted ? dfa.acceptingCommand : null,
    source: commandId ? (aiCommand ? "gemini" : "regex") : "none",
    contextState: null,
    flowActive: false
  };
}

export async function geminiRecognize(text, {
  client,
  model = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
  attemptTimeoutMs = GEMINI_ATTEMPT_TIMEOUT_MS,
  totalTimeoutMs = GEMINI_TOTAL_TIMEOUT_MS,
  maxAttempts = GEMINI_MAX_ATTEMPTS,
  sleep,
  random
} = {}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!client && !apiKey) return null;
  const ai = client || new GoogleGenAI({ apiKey });
  const prompt = `Classify the text as one registered intent or UNKNOWN. Extract explicit entities only. Text: ${JSON.stringify(text)}`;
  const response = await retryGeminiRequest(({ signal, timeoutMs }) => ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseJsonSchema: GEMINI_INTENT_SCHEMA,
      temperature: 0,
      maxOutputTokens: 96,
      abortSignal: signal,
      httpOptions: { timeout: timeoutMs }
    }
  }), { attemptTimeoutMs, totalTimeoutMs, maxAttempts, sleep, random });

  let parsed;
  try {
    parsed = JSON.parse(String(response?.text || ""));
  } catch (error) {
    throw new GeminiRecognitionError("invalid_response", null, 1, error);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) ||
    typeof parsed.intent !== "string" ||
    ![...Object.keys(COMMANDS), "UNKNOWN"].includes(parsed.intent) ||
    !Number.isFinite(parsed.confidence) || parsed.confidence < 0 || parsed.confidence > 1 ||
    !parsed.entities || typeof parsed.entities !== "object" || Array.isArray(parsed.entities) ||
    typeof parsed.normalizedCommand !== "string") {
    throw new GeminiRecognitionError("invalid_response");
  }
  if (parsed.intent === "UNKNOWN") return null;
  return {
    intent: parsed.intent,
    confidence: parsed.confidence,
    entities: parsed.entities,
    normalizedCommand: COMMANDS[parsed.intent].canonical
  };
}
