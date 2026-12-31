#!/usr/bin/env node
// mock-provider.mjs — zero-dependency Node http server simulating an
// OpenAI-compatible provider, for Sentinel's e2e rig (dev-tools/e2e.mjs).
//
//   node dev-tools/mock-provider.mjs [port=9911]
//
// Endpoints
//   POST /chat/completions      (also POST /v1/chat/completions — same handler;
//                               the /v1 prefix is stripped, so a provider whose
//                               base_url already ends in /v1 works untouched)
//   GET  /models                (also /v1/models) — OpenAI list shape; this is
//                               what Sentinel's tick/probe recovery pings
//   GET  /stats                 { requests, byKey, conversations, rounds }
//   GET  /reset                 zero counters, clear per-conversation round
//                               state, re-arm the 429 trap (armed=true)
//   GET  /disarm                armed=false — trap fully off until next /reset
//
// Scripted replies via env MOCK_SCRIPT, keyed by a hash of the FIRST user
// message in the request (the per-conversation round state):
//   "tools" — round 1 responds with tool_calls for function "remember"
//             (args {"fact":"mock"}); round 2+ responds content "MOCK_FINAL".
//             One e2e turn therefore costs exactly 2 processed requests
//             (one tool round + one final).
//   "plain" — always content "MOCK_PLAIN".
//   "slow"  — waits 3s, then content "MOCK_SLOW".
// MOCK_DELAY_MS (ms) is added to every response.
//
// The 429 trap (env MOCK_FAIL_WITH, e.g. "429"): while armed, the FIRST request
// per Bearer token is rejected with that status (with retry-after: 1) — this
// drives Sentinel's same-request key failover and its out-of-band probe
// recovery. Accounting mirrors the gork mock:
//   requests      — processed provider calls only (injected 429s excluded)
//   byKey         — ALL attempts per 8-char key prefix (429s included)
//   conversations — distinct first-user-text hashes among PROCESSED requests
// Every processed call logs `[mock] conv=<hash> round=<n> -> <finish>`.

import { createHash } from "node:crypto";
import http from "node:http";

const PORT = Number(process.argv[2]) || 9911;
const SCRIPT = String(process.env.MOCK_SCRIPT || "plain").toLowerCase();
const FAIL_STATUS = Number(process.env.MOCK_FAIL_WITH || 0) || 0;
const EXTRA_DELAY = Math.max(Number(process.env.MOCK_DELAY_MS || 0) || 0, 0);
const SLOW_MS = 3000;

const state = {
  armed: FAIL_STATUS > 0, // re-set to true by /reset
  requests: 0, // processed only — injected 429s excluded
  byKey: {}, // ALL attempts per 8-char key prefix (429s included)
  seen: new Set(), // tokens that already ate their injected 429
  rounds: new Map(), // first-user-text hash -> round number
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MODEL = "mock-1";

function send(res, status, body, extraHeaders = {}) {
  if (res.writableEnded) return;
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(payload), ...extraHeaders });
  res.end(payload);
}

function bearerToken(req) {
  const raw = String(req.headers.authorization || "");
  return raw.startsWith("Bearer ") && raw.slice(7).trim() ? raw.slice(7).trim() : "anon";
}

function firstUserText(messages) {
  const msgs = Array.isArray(messages) ? messages : [];
  const first = msgs.find((m) => m && m.role === "user");
  return String(first?.content ?? "");
}

async function chatCompletion(req, res, body) {
  const token = bearerToken(req);
  const prefix = token.slice(0, 8);
  state.byKey[prefix] = (state.byKey[prefix] || 0) + 1;

  // the per-key first-request trap — the heartbeat of key-rotation testing
  if (state.armed && FAIL_STATUS > 0 && !state.seen.has(token)) {
    state.seen.add(token);
    console.log(`[mock] conv=? 429 trap -> ${FAIL_STATUS} (token ${prefix}…, armed)`);
    return send(res, FAIL_STATUS, {
      error: { message: `mock injected ${FAIL_STATUS} (first request per key)`, type: "rate_limit_error", code: "mock_injected_failure" },
    }, { "retry-after": "1" });
  }

  const hash = createHash("sha256").update(firstUserText(body?.messages)).digest("hex").slice(0, 16);
  const round = (state.rounds.get(hash) || 0) + 1;
  state.rounds.set(hash, round);
  state.requests += 1;

  let message;
  let finish;
  let delayed = false;
  if (SCRIPT === "tools" && round === 1) {
    message = {
      role: "assistant",
      content: null,
      tool_calls: [{ id: `call_${hash}_${round}`, type: "function", function: { name: "remember", arguments: '{"fact":"mock"}' } }],
    };
    finish = "tool_calls";
  } else if (SCRIPT === "slow") {
    await sleep(SLOW_MS + EXTRA_DELAY);
    delayed = true;
    message = { role: "assistant", content: "MOCK_SLOW" };
    finish = "stop";
  } else {
    // "tools" round 2+ falls through to the final answer; "plain" is always plain
    message = { role: "assistant", content: SCRIPT === "tools" ? "MOCK_FINAL" : "MOCK_PLAIN" };
    finish = "stop";
  }
  if (!delayed) await sleep(EXTRA_DELAY); // MOCK_DELAY_MS applies to every response

  console.log(`[mock] conv=${hash} round=${round} -> ${finish}`);
  return send(res, 200, {
    id: `chatcmpl-mock-${hash}-${round}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: String(body?.model || MODEL),
    choices: [{ index: 0, message, finish_reason: finish }],
    usage: { prompt_tokens: 12, completion_tokens: SCRIPT === "tools" ? 7 : 5, total_tokens: 19 },
  });
}

const server = http.createServer(async (req, res) => {
  res.on("error", () => {}); // aborted failover attempts must not crash the mock
  try {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const path = (url.pathname.replace(/\/+$/, "") || "/").replace(/^\/v1(?=\/|$)/, ""); // accept /v1-prefixed forms

    if (req.method === "POST" && path === "/chat/completions") {
      let body = {};
      try {
        const raw = await new Promise((resolve, reject) => {
          let buf = "";
          req.on("data", (c) => {
            buf += c;
            if (buf.length > 20_000_000) reject(new Error("body too large"));
          });
          req.on("end", () => resolve(buf));
          req.on("error", reject);
        });
        body = raw ? JSON.parse(raw) : {};
      } catch {
        return send(res, 400, { error: { message: "invalid JSON body", type: "invalid_request_error" } });
      }
      return await chatCompletion(req, res, body);
    }

    if (req.method === "GET" && path === "/models") {
      // Sentinel's probe pings this to recover limited keys — the trap applies here too
      const token = bearerToken(req);
      state.byKey[token.slice(0, 8)] = (state.byKey[token.slice(0, 8)] || 0) + 1;
      if (state.armed && FAIL_STATUS > 0 && !state.seen.has(token)) {
        state.seen.add(token);
        console.log(`[mock] GET /models 429 trap -> ${FAIL_STATUS} (token ${token.slice(0, 8)}…, armed)`);
        return send(res, FAIL_STATUS, { error: { message: `mock injected ${FAIL_STATUS} (first request per key)`, type: "rate_limit_error" } }, { "retry-after": "1" });
      }
      return send(res, 200, {
        object: "list",
        data: [
          { id: MODEL, object: "model", created: Math.floor(Date.now() / 1000), owned_by: "mock-provider" },
          { id: "mock-2", object: "model", created: Math.floor(Date.now() / 1000), owned_by: "mock-provider" },
        ],
      });
    }

    if (req.method === "GET" && path === "/stats") {
      return send(res, 200, {
        requests: state.requests,
        byKey: state.byKey,
        conversations: state.rounds.size,
        rounds: Object.fromEntries(state.rounds),
        script: SCRIPT,
        armed: state.armed,
      });
    }

    if (req.method === "GET" && path === "/reset") {
      state.requests = 0;
      state.byKey = {};
      state.rounds.clear();
      state.seen.clear();
      state.armed = true; // re-arm the trap until the next /disarm
      console.log("[mock] reset — counters zeroed, round state cleared, trap armed");
      return send(res, 200, { ok: true, reset: true, armed: state.armed });
    }

    if (req.method === "GET" && path === "/disarm") {
      state.armed = false; // fully off until the next /reset
      console.log("[mock] disarmed — 429 trap off");
      return send(res, 200, { ok: true, disarmed: true, armed: false });
    }

    return send(res, 404, { error: { message: `not found: ${req.method} ${url.pathname}`, type: "invalid_request_error" } });
  } catch (err) {
    console.error(`[mock] handler error: ${err?.stack || err}`);
    return send(res, 500, { error: { message: "mock internal error", type: "api_error" } });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[mock] listening on 127.0.0.1:${PORT} (script=${SCRIPT}${FAIL_STATUS ? `, trap=${FAIL_STATUS} armed` : ", trap off"})`);
});
server.on("clientError", (_err, socket) => socket.destroy());
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => process.exit(0));
