// Gates the status page and its data endpoints — these can show real
// customer names, so unlike the webhook routes (which have their own
// per-platform secret checks) these fail closed if no credentials are set.
export function requireStatusAuth(req, res) {
  const username = process.env.STATUS_USERNAME;
  const password = process.env.STATUS_PASSWORD;
  if (!username || !password) {
    res.status(503).send("Status page auth not configured (STATUS_USERNAME / STATUS_PASSWORD).");
    return false;
  }

  const header = req.headers.authorization || "";
  const [scheme, encoded] = header.split(" ");
  if (scheme === "Basic" && encoded) {
    const decoded = Buffer.from(encoded, "base64").toString("utf-8");
    const sep = decoded.indexOf(":");
    const user = decoded.slice(0, sep);
    const pass = decoded.slice(sep + 1);
    if (user === username && pass === password) return true;
  }

  res.setHeader("WWW-Authenticate", 'Basic realm="MetaTelegramBot status"');
  res.status(401).send("Authentication required.");
  return false;
}
