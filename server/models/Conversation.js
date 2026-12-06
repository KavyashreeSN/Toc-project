import mongoose from "mongoose";

const messageSchema = new mongoose.Schema({
  role: { type: String, enum: ["user", "bot"], required: true },
  content: { type: String, required: true },
  recognition: Object
}, { _id: false, timestamps: true });

const conversationSchema = new mongoose.Schema({
  sessionId: { type: String, required: true, unique: true, index: true },
  messages: [messageSchema],
  pendingFlow: Object,
  currentState: { type: String, default: "Idle" }
}, { timestamps: true });

export default mongoose.models.Conversation || mongoose.model("Conversation", conversationSchema);
