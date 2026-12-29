// A minimal CDP (Chrome DevTools Protocol) client over WebSocket. This is what
// makes browser-use work from a read-only serverless function: Sentinel never
// runs a browser itself — it drives one that a provider (Browserbase) or the
// user's own node (VPS / Termux / desktop running Chromium with --remote-debugging-port)
// exposes as a CDP endpoint.
import WebSocket from "ws";

export class Cdp {
  private ws: WebSocket;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  constructor(cdpUrl: string) {
    const wsUrl = cdpUrl
      .replace(/^https:/, "wss:")
      .replace(/^http:/, "ws:")
      .replace(/\/devtools\/browser\/?$/, (m) => m);
    this.ws = new WebSocket(wsUrl, { perMessageDeflate: false });
  }

  private ready(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.ws.readyState === WebSocket.OPEN) return resolve();
      this.ws.once("open", () => resolve());
      this.ws.once("error", (err) => reject(err));
    });
  }

  private listen(): void {
    if ((this.ws as unknown as { __listening?: boolean }).__listening) return;
    (this.ws as unknown as { __listening?: boolean }).__listening = true;
    this.ws.on("message", (data) => {
      try {
        const msg = JSON.parse(String(data)) as { id?: number; error?: { message: string }; result?: unknown };
        if (typeof msg.id === "number") {
          const p = this.pending.get(msg.id);
          if (p) {
            this.pending.delete(msg.id);
            if (msg.error) p.reject(new Error(msg.error.message));
            else p.resolve(msg.result);
          }
        }
      } catch {
        // ignore non-JSON frames
      }
    });
  }

  async send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    await this.ready();
    this.listen();
    const id = ++this.seq;
    const payload: Record<string, unknown> = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    this.ws.send(JSON.stringify(payload));
    return await new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP timeout: ${method}`));
        }
      }, 45_000);
    });
  }

  async createSession(): Promise<string> {
    const res = await this.send<{ sessionId: string }>("Target.createTarget", { url: "about:blank" });
    return res.sessionId;
  }

  async navigate(sessionId: string, url: string): Promise<void> {
    await this.send("Page.navigate", { url }, sessionId);
    await new Promise((r) => setTimeout(r, 1500)); // settle heuristic; extract() re-checks
  }

  async evalJs<T = unknown>(sessionId: string, expression: string): Promise<T> {
    const res = await this.send<{ result?: { value?: unknown } }>(
      "Runtime.evaluate",
      { expression, returnByValue: true, awaitPromise: true },
      sessionId,
    );
    return res.result?.value as T;
  }

  async screenshot(sessionId: string): Promise<string> {
    const res = await this.send<{ data: string }>("Page.captureScreenshot", { format: "png" }, sessionId);
    return res.data;
  }

  async click(sessionId: string, selector: string): Promise<void> {
    await this.evalJs(sessionId, `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error("not found: ${selector.replace(/"/g, "")}"); el.scrollIntoView({block: "center"}); const r = el.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; })()`)
      .then(async (pos) => {
        const p = pos as { x: number; y: number };
        await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button: "left", clickCount: 1 }, sessionId);
        await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button: "left", clickCount: 1 }, sessionId);
      });
  }

  async type(sessionId: string, selector: string, text: string): Promise<void> {
    await this.evalJs(
      sessionId,
      `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error("not found"); el.focus(); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event("input", {bubbles: true})); el.dispatchEvent(new Event("change", {bubbles: true})); return true; })()`,
    );
  }

  async extractText(sessionId: string): Promise<string> {
    await new Promise((r) => setTimeout(r, 500));
    return await this.evalJs<string>(
      sessionId,
      "(() => ({title: document.title, url: location.href, text: (document.body ? document.body.innerText : '').slice(0, 20000)}))(this)",
    ).then((r) => (typeof r === "string" ? r : JSON.stringify(r)));
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      /* noop */
    }
  }
}
