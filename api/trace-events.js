import { getRecentTraceEvents } from "../lib/trace.js";
import { requireStatusAuth } from "../lib/auth.js";

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.status(405).end();
    return;
  }
  if (!requireStatusAuth(req, res)) return;

  const events = await getRecentTraceEvents();
  res.status(200).json({ events });
}
