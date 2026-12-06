import express from "express";
import { getAnalytics } from "../services/store.js";

const router = express.Router();

router.get("/", async (req, res) => {
  res.json(await getAnalytics());
});

export default router;
