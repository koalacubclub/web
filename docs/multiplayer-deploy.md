# Multiplayer deploy runbook

> Worker `koala-game` serves `https://game.koalacub.club` (custom domain, no
> workers.dev route). `SESSION_SECRET` is set. Account workers.dev subdomain
> registered as `rovira`.

The multiplayer backend is a **Cloudflare Worker + Durable Object** in `server/`.
The frontend is the `koala-web` Worker (`client/`, see
[architecture.md](./architecture.md), Deploy). They share the wire protocol in
`shared/`. This is a `pnpm` workspace: `client` + `server` + `shared`.

Everything below is verified locally (9 Durable Object tests in real `workerd`,
client tests, a 3-player headless relay smoke, and a 2-player browser check).
The steps below are account-bound (Cloudflare login, DNS).

## What each piece does

- `client/` — the Vite site. Connects to the game backend via
  `VITE_GAME_HTTP_URL` / `VITE_GAME_WS_URL`. If those aren't set in a production
  build, multiplayer is disabled and the game runs solo (no errors).
- `server/` — `worker.ts` issues a signed session cookie (`POST /session`) and
  upgrades `/world/main` to a WebSocket after checking Origin + session.
  `GameWorld` (Durable Object) relays presence + movement for one shared world.
- `shared/protocol.ts` — message types + world bounds, imported by both sides.

## 1. Cloudflare backend

```bash
# from repo root
pnpm exec wrangler login                                  # interactive (opens browser)

# set the cookie-signing secret for production
cd server
pnpm exec wrangler secret put SESSION_SECRET --env production   # paste a long random string

# deploy
pnpm exec wrangler deploy --env production
```

### DNS prerequisite for `game.koalacub.club`

`server/wrangler.jsonc` binds the production Worker to the custom domain
`game.koalacub.club`. The `koalacub.club` zone is on Cloudflare, so the
`custom_domain` route provisions the subdomain + TLS on deploy.

## 2. The site's game URLs

The site connects to the backend at the address baked into its build:
`VITE_GAME_HTTP_URL = https://game.koalacub.club` and
`VITE_GAME_WS_URL = wss://game.koalacub.club`, set in CI's `deploy` job
(`.github/workflows/ci.yml`). The server lets in only the origins in its
`ALLOWED_ORIGINS`; `client/src/hosting.test.ts` checks the two agree.

## 3. Verify live

- Open `https://www.koalacub.club` in two different browsers (or a normal +
  incognito window — they must have separate cookies to be separate players).
- Each should show the presence badge (`● 2 in the park`) and the other player's
  koala with a name tag, moving in real time.

## Cost & safety notes (from the architecture research)

- No game tick: the Durable Object hibernates when the park is idle, so it isn't
  billed for sitting empty. Do **not** add an `alarm`-driven loop.
- Positions are broadcast on receive (event-driven), never written to storage
  per frame. Only last-known position rides in the socket attachment.
- Inbound is rate-limited per session (best-effort anti-cheat). Anonymous
  sessions are mintable, so treat this as a soft guard, not a security boundary.
- Add a Cloudflare usage alert; there's no universal hard spend cap.
