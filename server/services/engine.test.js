import test from "node:test";
import assert from "node:assert/strict";
import {
  geminiRecognize,
  parseRetryAfter,
  recognizeInput,
  retryGeminiRequest
} from "./engine.js";

test("regex command recognition skips Gemini and sends canonical input through the DFA", async () => {
  let geminiCalled = false;
  const result = await recognizeInput("  CHECK   BALANCE ", {
    interpret: async () => { geminiCalled = true; return null; }
  });

  assert.equal(geminiCalled, false);
  assert.equal(result.source, "regex");
  assert.equal(result.regexMatches[0].id, "CHECK_BALANCE");
  assert.equal(result.canonical, "check balance");
  assert.equal(result.dfa.accepted, true);
  assert.equal(result.dfa.acceptingCommand, "CHECK_BALANCE");
  assert.equal(result.dfa.trace.length, result.canonical.length);
});

test("book a ticket is recognized by regex and accepted by the DFA", async () => {
  const result = await recognizeInput("book a ticket", {
    interpret: async () => { throw new Error("Gemini must not run for regex matches"); }
  });

  assert.equal(result.regexMatches[0].id, "BOOK_TICKET");
  assert.equal(result.dfa.accepted, true);
  assert.equal(result.dfa.acceptingCommand, "BOOK_TICKET");
});

test("unknown command is rejected when Gemini is unavailable", async () => {
  const result = await recognizeInput("make me a sandwich", { interpret: async () => null });

  assert.equal(result.source, "none");
  assert.deepEqual(result.regexMatches, []);
  assert.equal(result.ai, null);
  assert.equal(result.dfa.accepted, false);
  assert.equal(result.dfa.finalState, "qd");
});

test("Gemini failure is exposed as metadata without fabricating an intent", async () => {
  const error = new Error("DEADLINE_EXCEEDED");
  error.status = 504;
  const result = await recognizeInput("please arrange something", {
    interpret: async () => { throw error; }
  });

  assert.equal(result.ai, null);
  assert.equal(result.aiStatus, "timeout");
  assert.deepEqual(result.geminiError, { code: "timeout", status: 504 });
  assert.equal(result.source, "none");
  assert.equal(result.dfa.accepted, false);
});

test("natural-language Gemini intent is validated and normalized before DFA processing", async () => {
  const result = await recognizeInput("How much cash is left in my account?", {
    interpret: async () => ({
      intent: "CHECK_BALANCE",
      confidence: 0.97,
      entities: {},
      normalizedCommand: "arbitrary AI text must not be trusted"
    })
  });

  assert.equal(result.source, "gemini");
  assert.deepEqual(result.regexMatches, []);
  assert.equal(result.ai.intent, "CHECK_BALANCE");
  assert.equal(result.canonical, "check balance");
  assert.equal(result.dfa.accepted, true);
  assert.equal(result.dfa.acceptingCommand, "CHECK_BALANCE");
});

test("follow-up inputs return the same recognition contract without invoking Gemini", async () => {
  const result = await recognizeInput("Bangalore", {
    allowGemini: false,
    mode: "follow_up",
    interpret: async () => { throw new Error("Gemini must not run during a follow-up"); }
  });

  assert.equal(result.mode, "follow_up");
  assert.equal(result.regexEvaluated, false);
  assert.deepEqual(result.regexMatches, []);
  assert.equal(result.ai, null);
  assert.equal(result.dfa.processed, false);
  assert.equal(result.dfa.accepted, false);
  assert.equal(result.dfa.finalState, "not_run");
  assert.deepEqual(result.dfa.trace, []);
});

test("Gemini retries transient failures with exponential backoff and jitter", async () => {
  const delays = [];
  let attempts = 0;
  const result = await retryGeminiRequest(async () => {
    attempts += 1;
    if (attempts < 3) {
      const error = new Error("temporary provider failure");
      error.status = attempts === 1 ? 503 : 504;
      throw error;
    }
    return "ok";
  }, {
    sleep: async delay => delays.push(delay),
    random: () => 0.5
  });

  assert.equal(result, "ok");
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [1000, 2000]);
});

test("Gemini respects Retry-After and does not retry invalid requests", async () => {
  assert.equal(parseRetryAfter({ "Retry-After": "3" }), 3000);
  assert.equal(parseRetryAfter({ "retry-after": "Thu, 01 Jan 1970 00:00:05 GMT" }, 1000), 4000);

  const delays = [];
  await retryGeminiRequest(async () => {
    const error = new Error("rate limited");
    error.status = 429;
    error.headers = { "retry-after": "3" };
    if (delays.length) return "ok";
    throw error;
  }, { sleep: async delay => delays.push(delay), random: () => 0.5 });
  assert.deepEqual(delays, [3000]);

  let attempts = 0;
  await assert.rejects(retryGeminiRequest(async () => {
    attempts += 1;
    const error = new Error("invalid request");
    error.status = 400;
    throw error;
  }, { sleep: async () => assert.fail("invalid requests must not be retried") }), {
    code: "invalid_request"
  });
  assert.equal(attempts, 1);
});

test("Gemini retries service overload but does not retry authentication failures", async () => {
  let overloadAttempts = 0;
  const overloadResult = await retryGeminiRequest(async () => {
    overloadAttempts += 1;
    if (overloadAttempts === 1) {
      const error = new Error("service overloaded");
      error.status = 529;
      throw error;
    }
    return "recovered";
  }, { sleep: async () => {}, random: () => 0.5 });
  assert.equal(overloadResult, "recovered");
  assert.equal(overloadAttempts, 2);

  let authAttempts = 0;
  await assert.rejects(retryGeminiRequest(async () => {
    authAttempts += 1;
    const error = new Error("invalid API key");
    error.status = 401;
    throw error;
  }), { code: "invalid_api_key" });
  assert.equal(authAttempts, 1);
});

test("Gemini logs status, failure reason, latency, and retry count", async () => {
  const logs = [];
  const originalInfo = console.info;
  const originalWarn = console.warn;
  let time = 1000;
  let attempts = 0;
  console.info = (event, details) => logs.push({ level: "info", event, details });
  console.warn = (event, details) => logs.push({ level: "warn", event, details });

  try {
    await retryGeminiRequest(async () => {
      attempts += 1;
      if (attempts === 1) {
        const error = new Error("upstream deadline exceeded");
        error.status = 504;
        throw error;
      }
      return { sdkHttpResponse: { responseInternal: { status: 200 } } };
    }, {
      sleep: async delay => { time += delay; },
      random: () => 0.5,
      now: () => time
    });
  } finally {
    console.info = originalInfo;
    console.warn = originalWarn;
  }

  assert.deepEqual(logs[0], {
    level: "warn",
    event: "[Gemini] attempt failed",
    details: {
      attempt: 1,
      retryCount: 0,
      attemptLatencyMs: 0,
      latencyMs: 0,
      status: 504,
      failureReason: "timeout",
      retrying: true,
      retryDelayMs: 1000
    }
  });
  assert.deepEqual(logs[1], {
    level: "info",
    event: "[Gemini] request succeeded",
    details: { attempts: 2, retryCount: 1, latencyMs: 1000, status: 200 }
  });
});

test("Gemini attempt timeout aborts the active request", async () => {
  let receivedSignal;
  await assert.rejects(retryGeminiRequest(({ signal }) => {
    receivedSignal = signal;
    return new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  }, { attemptTimeoutMs: 5, totalTimeoutMs: 20, maxAttempts: 1 }), {
    code: "timeout"
  });
  assert.equal(receivedSignal.aborted, true);
});

test("Gemini uses structured JSON output and rejects malformed responses", async () => {
  let request;
  const client = {
    models: {
      generateContent: async options => {
        request = options;
        return {
          text: JSON.stringify({
            intent: "CHECK_BALANCE",
            confidence: 0.95,
            entities: {},
            normalizedCommand: "check balance"
          })
        };
      }
    }
  };
  const result = await geminiRecognize("How much money do I have?", { client, model: "test-model" });

  assert.equal(result.intent, "CHECK_BALANCE");
  assert.equal(result.normalizedCommand, "check balance");
  assert.equal(request.model, "test-model");
  assert.equal(request.config.responseMimeType, "application/json");
  assert.equal(request.config.maxOutputTokens, 96);
  assert.equal(request.config.responseJsonSchema.type, "object");
  assert.equal(request.config.httpOptions.timeout, 10_000);

  await assert.rejects(geminiRecognize("anything", {
    client: { models: { generateContent: async () => ({ text: "not JSON" }) } },
    maxAttempts: 1
  }), { code: "invalid_response" });
});
