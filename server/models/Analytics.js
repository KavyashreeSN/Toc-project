import mongoose from "mongoose";

const analyticsSchema = new mongoose.Schema({
  input: String,
  normalizedInput: String,
  regexRecognized: Boolean,
  aiRecognized: Boolean,
  dfaAccepted: Boolean,
  finalCommand: String,
  source: String
}, { timestamps: true });

export default mongoose.models.Analytics || mongoose.model("Analytics", analyticsSchema);
