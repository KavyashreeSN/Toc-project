import "dotenv/config";
import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import mongoose from "mongoose";
import path from "node:path";
import { fileURLToPath } from "node:url";
import recognitionRouter from "./server/routes/recognition.js";
import chatRouter from "./server/routes/chat.js";
import analyticsRouter from "./server/routes/analytics.js";

const app = express();
const port = Number(process.env.PORT || 5500);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

app.use(cors({ origin: true }));
app.use(express.json({ limit: "100kb" }));
app.use("/api", rateLimit({ windowMs: 60_000, limit: 100, standardHeaders: "draft-7" }));

app.use("/api", recognitionRouter);
app.use("/api/chat", chatRouter);
app.use("/api/analytics", analyticsRouter);
app.use(express.static(__dirname));

app.use((error, req, res, next) => {
  console.error(error);
  res.status(500).json({ error: "Internal server error" });
});

async function start() {
  if (process.env.MONGODB_URI) {
    try {
      await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 2500 });
      console.log("MongoDB connected");
    } catch (error) {
      console.warn(`MongoDB unavailable: ${error.message}. Using in-memory session storage.`);
    }
  } else {
    console.warn("MONGODB_URI is not set. Using in-memory session storage.");
  }

  app.listen(port, "127.0.0.1", () => {
    console.log(`CommandFlow running at http://127.0.0.1:${port}`);
  });
}

start();
