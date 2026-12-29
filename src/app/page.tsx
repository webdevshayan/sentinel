import Link from "next/link";

export default function Landing() {
  return (
    <div className="landing">
      <div style={{ fontWeight: 700, fontSize: 20, marginBottom: 40 }}>
        sentinel<span style={{ color: "var(--accent)" }}>.</span>
      </div>
      <h1>
        AI teammates that actually work
        <br />
        while you sleep.
      </h1>
      <p className="muted" style={{ fontSize: 18, maxWidth: 640 }}>
        Sentinel is an open-source take on the &ldquo;agent with a computer&rdquo; model: named agents with
        jobs, persistent memory and their own browser screen on a shared cloud computer. Routines run
        around the clock. Browser use and computer use work from a read-only serverless host. Your files
        live where <em>you</em> decide — your VPS, your Termux phone, your Arch desktop.
      </p>
      <div className="row" style={{ margin: "26px 0 40px" }}>
        <Link className="btn primary" href="/signin">
          Create an account
        </Link>
        <Link className="btn" href="https://github.com/webdevshayan/sentinel">
          Star on GitHub
        </Link>
      </div>
      <div className="grid2">
        <div className="card">
          <h3>Browser use + computer use</h3>
          <p className="muted">
            Agents drive real browsers through Browserbase (add as many keys/accounts as you have) or any
            CDP endpoint, and run shell + file operations on your own hardware. The Vercel brain is
            read-only by design — execution happens remotely.
          </p>
        </div>
        <div className="card">
          <h3>Multi-provider, multi-key, zero-delay</h3>
          <p className="muted">
            Bring Grok, OpenRouter, OpenAI or a self-hosted model. Add unlimited keys per provider. A
            persistent health ledger + out-of-band probe means the first call always goes to a known-good
            key — exhausted accounts never add latency.
          </p>
        </div>
        <div className="card">
          <h3>Routines — 24/7</h3>
          <p className="muted">
            &ldquo;Every weekday at 8am&rdquo; and webhooks. Five-minute granularity, run history, honest failure
            reasons. Vercel Cron floors it, a 5-minute heartbeat drives it.
          </p>
        </div>
        <div className="card">
          <h3>Consent-first safety</h3>
          <p className="muted">
            Approval cards in plain language. Auto Review — an independent model pass — classifies every
            sensitive action. &ldquo;Always allow&rdquo; pre-approves recurring types. Everything lands in the audit log.
          </p>
        </div>
      </div>
      <p className="kv" style={{ marginTop: 34 }}>
        MIT licensed · clean-room architecture (zero proprietary code) · Turso/Postgres dual-driver ·
        Expo mobile app ships from the same repo
      </p>
    </div>
  );
}
