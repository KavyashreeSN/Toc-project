import mongoose from "mongoose";
import Conversation from "../models/Conversation.js";
import Analytics from "../models/Analytics.js";

const memory = new Map();

export async function getSession(sessionId) {
  if (mongoose.connection.readyState === 1) {
    return await Conversation.findOneAndUpdate(
      { sessionId },
      { $setOnInsert: { messages: [], pendingFlow: null, currentState: "Idle" } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  }
  if (!memory.has(sessionId)) memory.set(sessionId, { sessionId, messages: [], pendingFlow: null, currentState: "Idle" });
  return memory.get(sessionId);
}

export async function saveSession(session) {
  if (mongoose.connection.readyState === 1) await session.save();
  else memory.set(session.sessionId, session);
}

export async function recordAnalytics(data) {
  if (mongoose.connection.readyState === 1) await Analytics.create(data);
  memory.set(`analytics:${Date.now()}:${Math.random()}`, data);
}

export async function getAnalytics() {
  let records;
  if (mongoose.connection.readyState === 1) {
    records = await Analytics.find().sort({ createdAt: -1 }).limit(500).lean();
  } else {
    records = [...memory.entries()].filter(([key]) => key.startsWith("analytics:")).map(([, value]) => value);
  }
  const commands = {};
  for (const record of records) if (record.finalCommand) commands[record.finalCommand] = (commands[record.finalCommand] || 0) + 1;
  return {
    total: records.length,
    regexRecognized: records.filter(r => r.regexRecognized).length,
    aiAssisted: records.filter(r => r.aiRecognized).length,
    dfaAccepted: records.filter(r => r.dfaAccepted).length,
    rejected: records.filter(r => !r.dfaAccepted).length,
    frequentCommands: Object.entries(commands).map(([command, count]) => ({ command, count })).sort((a, b) => b.count - a.count),
    history: records.slice(0, 20)
  };
}
