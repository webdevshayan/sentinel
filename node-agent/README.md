# node-agent

A tiny, zero-dependency Node.js server that runs on **hardware you own** — a VPS, a Termux phone, an Arch desktop — and does the things Sentinel's serverless brain cannot: hold files, run shell commands, drive a local browser.

One file (`node-agent.js`), CommonJS, Node >= 18, no npm dependencies.

## Why Sentinel stays read-only on Vercel

Sentinel's brain is hosted on Vercel: functions are ephemeral, the filesystem is read-only, and there is no shell. So the durable, stateful work — the agent's files, shell execution, browser automation — happens on **your** machine. You run `node-agent` locally; Sentinel calls it over HTTPS with a bearer secret (`NODE_SECRET`). Sentinel only stores the node's URL and the encrypted secret.

## Quickstart

### VPS (systemd)

```bash
cd sentinel/node-agent
./install.sh --systemd
# optional: start at boot without logging in
sudo loginctl enable-linger $USER
```

### Arch Linux (systemd or manual)

```bash
sudo pacman -S nodejs
cd sentinel/node-agent
./install.sh --systemd     # or plain ./install.sh and start with nohup
```

### Termux (Android)

```bash
pkg install nodejs-lts
cd sentinel/node-agent
./install.sh               # writes .env + a termux-services run unit
pkg install termux-services
sv up sentinel-node
termux-wake-lock           # keep Android from sleeping the agent
```

## Exposing it over HTTPS (required)

Sentinel is serverless HTTPS-only — it cannot reach `http://127.0.0.1:8787`. Keep `BIND=127.0.0.1` and terminate TLS in front:

```bash
# Cloudflare Tunnel — quickest, no firewall changes:
cloudflared tunnel --url http://127.0.0.1:8787

# Caddy one-liner (auto-HTTPS with your own domain):
echo 'nodes.yourdomain.com { reverse_proxy 127.0.0.1:8787 }' >> /etc/caddy/Caddyfile
```

Tailscale also works: `tailscale serve https / http://127.0.0.1:8787`.

## Environment variables

| Var | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | Listen port |
| `BIND` | `127.0.0.1` | Bind address. `0.0.0.0` = opt-in public binding (put a TLS reverse proxy in front) |
| `NODE_SECRET` | — | **Required.** Bearer secret; every request must send `authorization: Bearer <NODE_SECRET>` |
| `SENTINEL_NODE_HOME` | `$HOME/sentinel-node` | Filesystem root — the ONLY directory the agent can touch |
| `ALLOW_SHELL` | unset | Set to `1` to enable `POST /shell`. Off by default |

`install.sh` writes these to a `.env` next to `node-agent.js` (chmod 600); the agent auto-loads it, and real environment variables always win.

## API (all POST, JSON in/out)

| Endpoint | Body | Response |
|---|---|---|
| `/health` | `{}` | `{ok, uptime, home}` |
| `/fs/list` | `{path}` | `{ok, entries:[{name, dir, size}]}` |
| `/fs/read` | `{path, maxBytes}` | `{ok, content, b64, truncated}` — maxBytes default 2,000,000 |
| `/fs/write` | `{path, b64}` | `{ok, bytes}` |
| `/fs/delete` | `{path}` | `{ok}` |
| `/shell` | `{cmd, timeoutMs}` | `{ok, stdout, stderr, code}` — only with `ALLOW_SHELL=1` |
| `/browser/op` | `{op, args}` | local Playwright if installed, else `{ok:false, error:"no browser runtime…"}` |

Each `/browser/op` call runs a **fresh** browser (stateless), so pass `args.url` on every op. To enable it on a node: `cd node-agent && npm i playwright && npx playwright install chromium` — the agent picks up any playwright resolvable from its directory (no hard dependency; without it the endpoint just reports the fallback error).

## Security notes

**What the agent CAN do** (with the secret):
- List/read/write/delete files **inside `SENTINEL_NODE_HOME` only** — traversal (`../`), absolute paths, and symlinks that escape the root are resolved then rejected; writes are re-verified after landing
- Run shell commands with a hard timeout (default 30s, max 120s, SIGKILL), 1 MB stdout/stderr caps, and a simple blocklist — **only if you set `ALLOW_SHELL=1`**
- Drive a local Playwright/Chromium per request, if you installed it on the node

**What it CANNOT do:**
- Serve or be reached without the bearer secret — compared timing-safely; wrong/missing token → `401 {"ok":false,"error":"bad or missing bearer token"}`
- Touch anything outside `SENTINEL_NODE_HOME` via the fs endpoints
- Expose itself publicly by default — it binds `127.0.0.1` unless you set `BIND=0.0.0.0`
- Accept bodies over 25 MB (413), non-JSON bodies (400), or run with no `NODE_SECRET` set (refuses to start)
- Print the secret — startup logs only a truncated SHA-256 fingerprint

The shell blocklist (`rm -rf /`, `mkfs`, `dd if=`, `:(){`) is best-effort, **not** a sandbox. Run the agent under a dedicated user with a modest `SENTINEL_NODE_HOME` if you want tighter bounds.

## Register the node in Sentinel UI

1. Open Sentinel → **Nodes** → **Add node**
2. **Name**: anything (`home-vps`, `pixel-phone`, `arch-box`)
3. **Kind**: `vps` / `termux` / `desktop`
4. **URL**: your HTTPS host (`https://nodes.yourdomain.com` or the `trycloudflare.com` URL) — no trailing slash
5. **Secret**: the `NODE_SECRET` printed by `install.sh`

Sentinel immediately pings `POST /health` and flips the node to **online**. Its status updates on every call.
