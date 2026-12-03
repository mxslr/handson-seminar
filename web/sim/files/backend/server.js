/*
 * A small backend that calls the model API.
 *
 * No dependencies, so it runs without npm install:
 *     node backend/server.js
 *
 * Then call it. Windows PowerShell:
 *     Invoke-RestMethod -Uri http://127.0.0.1:3000/api/readiness -Method Post -ContentType "application/json" -Body '{"study_hours_per_week":12,"practice_exam_score":80,"labs_completed":18,"experience_months":6,"exam_level":"associate"}'
 *
 * macOS, Linux, or Git Bash:
 *     curl -X POST http://127.0.0.1:3000/api/readiness -H "Content-Type: application/json" -d '{"study_hours_per_week":12,"practice_exam_score":80,"labs_completed":18,"experience_months":6,"exam_level":"associate"}'
 *
 * The backend doesn't know which model sits behind the API.
 * It only knows one address and one JSON shape.
 */

const http = require("node:http");

const MODEL_API = process.env.MODEL_API || "http://127.0.0.1:8000";
const PORT = process.env.PORT || 3000;

const ADVICE = {
  practice_exam_score: "Take two more full practice exams",
  labs_completed: "Finish five more hands-on labs",
  study_hours_per_week: "Add three study hours a week",
  experience_months: "Build one small project with this technology",
  exam_level: "Consider starting with a lower level exam",
};

const history = [];

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => (data += chunk));
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new Error("Body is not valid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function send(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload, null, 2));
}

async function callModel(input) {
  const res = await fetch(`${MODEL_API}/predict`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`Model API rejected the request (${res.status}): ${await res.text()}`);
  }
  return res.json();
}

function addDays(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/api/history") {
    return send(res, 200, { total: history.length, latest: history.slice(-10) });
  }
  if (req.method !== "POST" || req.url !== "/api/readiness") {
    return send(res, 404, { message: "Route not found" });
  }

  try {
    const input = await readBody(req);
    const prediction = await callModel(input);

    // Business rules live here, not in the model.
    const p = prediction.pass_probability;
    const weakest = [...prediction.factors].sort((a, b) => a.impact - b.impact)[0];

    const result = {
      readiness: p >= 0.75 ? "Ready to book" : p >= 0.5 ? "Almost there" : "Needs more prep",
      chance: `${Math.round(p * 100)}% chance of passing`,
      advice: weakest.impact < 0 ? ADVICE[weakest.feature] : "Keep your current routine",
      suggested_exam_date: addDays(p >= 0.75 ? 7 : p >= 0.5 ? 21 : 42),
      model_version: prediction.model_version,
    };

    history.push({ input, readiness: result.readiness });
    return send(res, 200, result);
  } catch (err) {
    return send(res, 502, { message: "Could not get a prediction", detail: String(err.message || err) });
  }
});

server.listen(PORT, () => {
  console.log(`Backend running on http://127.0.0.1:${PORT}`);
  console.log(`Forwarding predictions to ${MODEL_API}/predict`);
});
