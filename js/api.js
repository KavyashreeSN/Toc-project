"use strict";

window.CommandFlowAPI = {
  async request(path, options = {}) {
    try {
      const response = await fetch(path, {
        ...options,
        headers: { "Content-Type": "application/json", ...(options.headers || {}) }
      });
      let data;
      try {
        data = await response.json();
      } catch {
        throw new Error(`The server returned an invalid response (${response.status}).`);
      }
      if (!response.ok) throw new Error(data?.error || `Request failed (${response.status}).`);
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new Error("The server returned an empty or invalid response.");
      }
      return data;
    } catch (error) {
      console.error("[CommandFlow] API request failed", { path, message: error.message });
      throw error;
    }
  },
  recognize(input) {
    return this.request("/api/recognize", { method: "POST", body: JSON.stringify({ input }) });
  },
  chat(sessionId, input) {
    return this.request("/api/chat/message", { method: "POST", body: JSON.stringify({ sessionId, input }) })
      .then(data => {
        const recognition = data.recognition;
        const valid = typeof data.sessionId === "string" &&
          typeof data.response === "string" &&
          typeof data.currentState === "string" &&
          recognition && typeof recognition === "object" &&
          typeof recognition.mode === "string" &&
          typeof recognition.source === "string" &&
          typeof recognition.regexEvaluated === "boolean" &&
          (recognition.contextState === null || typeof recognition.contextState === "string") &&
          typeof recognition.flowActive === "boolean" &&
          Array.isArray(recognition.regexMatches) &&
          typeof recognition.aiStatus === "string" &&
          (recognition.ai === null || (recognition.ai && typeof recognition.ai === "object")) &&
          recognition.dfa && typeof recognition.dfa === "object" &&
          typeof recognition.dfa.processed === "boolean" &&
          typeof recognition.dfa.accepted === "boolean" &&
          typeof recognition.dfa.finalState === "string" &&
          Array.isArray(recognition.dfa.trace) &&
          recognition.dfa.trace.every(step => step && typeof step.from === "string" &&
            typeof step.symbol === "string" && typeof step.to === "string" &&
            typeof step.valid === "boolean");
        if (!valid) {
          const error = new Error("The chat API response is missing required recognition fields.");
          console.error("[CommandFlow] Invalid chat response contract", {
            hasSessionId: typeof data.sessionId === "string",
            hasResponse: typeof data.response === "string",
            hasRecognition: Boolean(recognition),
            hasRegexMatches: Array.isArray(recognition?.regexMatches),
            hasDfaTrace: Array.isArray(recognition?.dfa?.trace)
          });
          throw error;
        }
        console.debug("[CommandFlow] Recognition response", {
          mode: recognition.mode,
          source: recognition.source,
          regexMatchCount: recognition.regexMatches.length,
          aiUsed: Boolean(recognition.ai),
          dfaAccepted: recognition.dfa.accepted,
          transitionCount: recognition.dfa.trace.length
        });
        return data;
      });
  },
  createSession(sessionId) {
    return this.request("/api/chat/session", { method: "POST", body: JSON.stringify({ sessionId }) });
  },
  resetSession(sessionId) {
    return this.request("/api/chat/reset", { method: "POST", body: JSON.stringify({ sessionId }) });
  },
  analytics() {
    return this.request("/api/analytics");
  },
  testRegex(pattern, text) {
    return this.request("/api/regex/test", { method: "POST", body: JSON.stringify({ pattern, text }) });
  }
};
