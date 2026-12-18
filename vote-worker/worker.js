/*
  K9BAN vote helper (a Cloudflare Worker)

  A Worker is a small program that runs on Cloudflare's servers.
  The website sends it requests, and it answers with data.

  It does two jobs:
    GET  /results  -> returns how many votes each radio has
    GET  /comments -> returns the 10 newest comments, to show on the site
    POST /vote     -> saves a vote (and optional comment), then emails Brent

  Votes are stored in a D1 database (Cloudflare's free SQL database),
  which is connected to this Worker under the name "DB".
  Email goes out through SMTP2GO, using the SMTP2GO_API_KEY secret.
*/

// The only radios people are allowed to vote for.
const RADIOS = {
  "id-5200a": "Icom ID-5200A",
  "ftm-510dr": "Yaesu FTM-510DR ASP",
};

// Only pages on these sites may talk to this Worker.
const ALLOWED_ORIGINS = ["https://k9ban.net", "https://www.k9ban.net"];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const cors = {
      "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };

    // Browsers send an "OPTIONS" check before a POST from another site.
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: cors });
    }

    if (url.pathname === "/results" && request.method === "GET") {
      return json(await getTotals(env), cors);
    }

    if (url.pathname === "/comments" && request.method === "GET") {
      // Only votes that left a comment, newest first.
      const { results } = await env.DB.prepare(
        "SELECT radio, callsign, comment, created_at FROM votes WHERE comment <> '' ORDER BY id DESC LIMIT 10"
      ).all();
      const comments = results.map((row) => ({
        radio: RADIOS[row.radio] || row.radio,
        callsign: row.callsign || "",
        comment: row.comment,
        date: (row.created_at || "").slice(0, 10),
      }));
      return json(comments, cors);
    }

    if (url.pathname === "/vote" && request.method === "POST") {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: "Bad request" }, cors, 400);
      }

      const radio = String(body.radio || "");
      if (!RADIOS[radio]) {
        return json({ error: "Unknown radio" }, cors, 400);
      }
      // Keep comments to a sensible length.
      const comment = String(body.comment || "").trim().slice(0, 500);
      const callsign = String(body.callsign || "").trim().toUpperCase().slice(0, 12);

      // Light spam protection: one vote per visitor per hour,
      // using a scrambled (hashed) copy of their IP address.
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const ipHash = await sha256(ip + (env.SALT || "k9ban"));
      const recent = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM votes WHERE ip_hash = ? AND created_at > datetime('now', '-1 hour')"
      ).bind(ipHash).first();
      if (recent && recent.n > 0) {
        return json({ error: "Thanks! You've already voted recently.", totals: await getTotals(env) }, cors, 429);
      }

      await env.DB.prepare(
        "INSERT INTO votes (radio, comment, callsign, ip_hash) VALUES (?, ?, ?, ?)"
      ).bind(radio, comment, callsign, ipHash).run();

      const totals = await getTotals(env);

      // Email Brent in the background through SMTP2GO.
      // If email fails, the vote still counts.
      try {
        const res = await fetch("https://api.smtp2go.com/v3/email/send", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            // The API key is stored as a secret in Cloudflare, never in this code.
            "X-Smtp2go-Api-Key": env.SMTP2GO_API_KEY,
          },
          body: JSON.stringify({
            sender: env.NOTIFY_FROM,
            to: [env.NOTIFY_TO],
            subject: `New radio vote: ${RADIOS[radio]}`,
            text_body:
              `Someone voted for the ${RADIOS[radio]}.\n\n` +
              `Callsign: ${callsign || "(not given)"}\n` +
              `Comment: ${comment || "(none)"}\n\n` +
              `Totals so far:\n` +
              Object.entries(RADIOS).map(([id, name]) => `  ${name}: ${totals[id]}`).join("\n"),
          }),
        });
        if (!res.ok) console.error("Email failed:", res.status, await res.text());
      } catch (err) {
        console.error("Email failed:", err.message);
      }

      return json({ ok: true, totals }, cors);
    }

    return json({ error: "Not found" }, cors, 404);
  },
};

// Count the votes for each radio.
async function getTotals(env) {
  const totals = {};
  for (const id of Object.keys(RADIOS)) totals[id] = 0;
  const { results } = await env.DB.prepare(
    "SELECT radio, COUNT(*) AS n FROM votes GROUP BY radio"
  ).all();
  for (const row of results) if (row.radio in totals) totals[row.radio] = row.n;
  return totals;
}

function json(data, headers, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...headers, "Content-Type": "application/json" },
  });
}

async function sha256(text) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
