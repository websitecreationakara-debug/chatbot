import { getRecentTraceEvents } from "../lib/trace.js";

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.status(405).end();
    return;
  }
  const events = await getRecentTraceEvents();
  res.status(200).json({ events });
}
