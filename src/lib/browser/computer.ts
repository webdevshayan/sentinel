// Computer use — one op surface over every session type.
//   hosted providers + browserless  → Playwright connectOverCDP (no local Chromium)
//   hyperbrowser                    → also exposes its HTTP computer-action endpoint
//   box                             → proxied to the user's machine (gork daemon surface)
// Ops mirror the daemon contract: navigate, click, type, read, scroll,
// screenshot, wait, press, eval, close — {ok:true,...} or {ok:false,error}.

import type { Session } from "./session";

const CLIP = 8000;
type Connected = { browser: any; page: any };
const connections = new WeakMap<Session, Promise<Connected>>();

async function connectCDP(session: Session): Promise<Connected> {
  const cached = connections.get(session);
  if (cached) return cached;
  const p = (async () => {
    const pw = await import("playwright-core");
    const browser = await pw.chromium.connectOverCDP(session.connectUrl!, { timeout: 15000 });
    const context = browser.contexts()[0] || (await browser.newContext());
    const page = context.pages()[0] || (await context.newPage());
    return { browser, page };
  })();
  connections.set(session, p);
  return p;
}

async function opBox(session: Session, op: any): Promise<any> {
  const base = (session.key || "").replace(/\/+$/, "");
  const secret = process.env.BOX_SECRET || process.env.GORK_REMOTE_SECRET || process.env.SENTINEL_SECRET || "";
  const res = await fetch(`${base}/v1/browser/op`, {
    method: "POST",
    headers: { "x-gork-secret": secret, "content-type": "application/json" },
    body: JSON.stringify(op),
  });
  const data = await res.json().catch(() => ({ ok: false, error: "box did not answer with JSON" }));
  return data;
}

const clip = (s: string) => String(s ?? "").slice(0, CLIP) || "ok";

export async function runOp(session: Session, op: { action: string; [k: string]: any }): Promise<any> {
  const action = String(op.action || "");

  if (session.provider === "box") return opBox(session, op);

  if (!session.connectUrl) {
    return { ok: false, error: `provider "${session.provider}" exposes no CDP url for this op` };
  }

  let conn: Connected;
  try {
    conn = await connectCDP(session);
  } catch (e: any) {
    return { ok: false, error: `connect failed: ${String(e.message || e).slice(0, 160)}` };
  }
  const { page, browser } = conn;

  try {
    switch (action) {
      case "navigate": {
        let url = String(op.url || "");
        if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
        await page.goto(url, { waitUntil: "load", timeout: 25000 });
        return { ok: true, action, url: page.url(), title: await page.title() };
      }
      case "click": {
        if (op.x !== undefined && op.y !== undefined) {
          await page.mouse.click(Number(op.x), Number(op.y));
          return { ok: true, action, x: op.x, y: op.y };
        }
        await page.click(String(op.selector), { timeout: 8000 });
        return { ok: true, action, selector: op.selector };
      }
      case "type": {
        if (op.selector) await page.fill(String(op.selector), String(op.text ?? ""), { timeout: 8000 });
        else await page.keyboard.type(String(op.text ?? ""), { delay: 20 });
        return { ok: true, action, typed: String(op.text ?? "").length };
      }
      case "press": {
        await page.keyboard.press(String(op.key || "Enter"));
        return { ok: true, action, key: op.key };
      }
      case "read": {
        const text = op.selector ? await page.locator(String(op.selector)).innerText({ timeout: 8000 }) : await page.evaluate(() => document.body?.innerText ?? "");
        return { ok: true, action, chars: String(text).length, text: clip(text) };
      }
      case "scroll": {
        await page.mouse.wheel(0, op.direction === "up" ? -600 : 600);
        return { ok: true, action };
      }
      case "screenshot": {
        const buf = (await page.screenshot({ type: "png" })) as Buffer;
        return { ok: true, action, format: "png", png: buf.toString("base64") };
      }
      case "wait": {
        if (op.selector) {
          await page.waitForSelector(String(op.selector), { timeout: Math.min(Number(op.ms) || 8000, 20000) });
          return { ok: true, action, found: op.selector };
        }
        await page.waitForTimeout(Math.min(Number(op.ms) || 1000, 20000));
        return { ok: true, action, waited_ms: op.ms };
      }
      case "eval": {
        const result = await page.evaluate(String(op.js || "1"));
        return { ok: true, action, result: clip(typeof result === "string" ? result : JSON.stringify(result)) };
      }
      case "close": {
        await browser.close().catch(() => {});
        return { ok: true, closed: true };
      }
      default:
        return { ok: false, error: `unknown action "${action}" — known: navigate, click, type, press, read, scroll, screenshot, wait, eval, close` };
    }
  } catch (e: any) {
    return { ok: false, error: `${action} failed: ${String(e.message || e).slice(0, 200)}` };
  }
}

export async function releaseSession(session: Session) {
  const conn = connections.get(session);
  if (conn) {
    try {
      const { browser } = await conn;
      await browser.close().catch(() => {});
    } catch {}
    // WeakMap entry dies with the session object
  }
  await session.stop();
}
