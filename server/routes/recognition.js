import express from "express";
import { COMMANDS, normalize, recognizeInput } from "../services/engine.js";
import { recordAnalytics } from "../services/store.js";

const router = express.Router();

router.post("/recognize", async (req, res) => {
  const original = typeof req.body?.input === "string" ? req.body.input.slice(0, 500) : "";
  const text = normalize(original);
  if (!text) return res.status(400).json({ error: "Input is required" });

  const recognition = await recognizeInput(original);
  console.info("[recognition] complete", {
    source: recognition.source,
    regexMatchCount: recognition.regexMatches.length,
    aiUsed: Boolean(recognition.ai),
    dfaAccepted: recognition.dfa.accepted,
    transitionCount: recognition.dfa.trace.length
  });

  await recordAnalytics({
    input: original,
    normalizedInput: recognition.canonical,
    regexRecognized: Boolean(recognition.regexMatches.length),
    aiRecognized: Boolean(recognition.ai),
    dfaAccepted: recognition.dfa.accepted,
    finalCommand: recognition.commandId,
    source: recognition.source
  });

  res.json({
    original,
    normalized: recognition.normalized,
    canonical: recognition.canonical,
    regex: { matches: recognition.regexMatches, recognized: Boolean(recognition.regexMatches.length) },
    ai: recognition.ai,
    dfa: recognition.dfa,
    accepted: recognition.dfa.accepted,
    command: recognition.commandId ? COMMANDS[recognition.commandId] : null,
    recognition
  });
});

router.post("/regex/test", (req, res) => {
  const pattern = typeof req.body?.pattern === "string" ? req.body.pattern.slice(0, 300) : "";
  const text = typeof req.body?.text === "string" ? req.body.text.slice(0, 1000) : "";
  if (!pattern) return res.status(400).json({ error: "Pattern is required" });
  try {
    const regex = new RegExp(pattern, "i");
    const match = regex.exec(text);
    res.json({ matched: Boolean(match), match: match?.[0] || null, groups: match?.groups || null, pattern: regex.source });
  } catch (error) {
    res.status(400).json({ error: "Invalid regular expression", detail: error.message });
  }
});

router.get("/commands", (req, res) => {
  res.json(Object.values(COMMANDS).map(({ id, name, state, canonical, patterns, phrases }) =>
    ({ id, name, state, canonical, phrases, regexPatterns: patterns.map(p => p.source) })));
});

export default router;
