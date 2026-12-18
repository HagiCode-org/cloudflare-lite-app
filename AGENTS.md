# AGENTS.md

Guidance for agents working in `cloudflare-lite-app`. `README.md` is the overview; this file holds the commands, the layout and the traps.

## What this repository is

A ticket app that runs entirely on Cloudflare: a Hono API in a Worker, a Vite + React front end served as Workers static assets, a D1 database, and Cloudflare Access for sign-in. It exists to check whether that combination is enough for simple apps. Production is `tickets.hagicode.com`.

## Layout

- `src/worker/`: `index.ts` (Hono API), `auth.ts` (Access JWT verification, the dev-user switch and the `view_as` cookie), `types.ts`.
- `src/client/`: React front end (`App.tsx`, `api.ts`, `main.tsx`, `style.css`).
- `migrations/`: D1 migrations (`0001_init.sql`).
- `test/`: unit tests for JWT verification (`auth.test.ts`).
- `wrangler.jsonc`: Worker entry, custom domain, static assets, the D1 binding (`DB`) and the Access team domain and audience.
- `.gitea/workflows/sync-main.yml`: keeps GitHub's `main` following the NAS. Do not change it.

## Commands

Run from the repository root (`package.json`):

```bash
pnpm install
pnpm dev                    # Vite dev server, http://localhost:5173
pnpm build                  # vite build
pnpm typecheck              # tsc --noEmit
pnpm test                   # node --test --experimental-strip-types test/*.test.ts
pnpm db:migrate:local       # apply migrations to the local D1
pnpm db:migrate:remote      # apply migrations to PRODUCTION D1 (see the traps below)
pnpm deploy                 # vite build && wrangler deploy
```

Local development: copy `.dev.vars.example` to `.dev.vars` (git-ignored). With `DEV_MODE=true`, `DEV_USER_EMAIL` stands in for the signed-in user, and the `X-Dev-User` request header switches to someone else. There is no Access locally.

## Traps

- The production D1 database holds real data. Before any `db:migrate:remote`, any `wrangler d1 ... --remote` command, or any `UPDATE`/`DELETE` against production, read the "Database safety" section of `README.md` and confirm the database name and uuid with the owner.
- Never edit a `migrations/*.sql` file that has already been applied. Add a new numbered file instead, and run `pnpm db:migrate:local` before the remote migration.
- `DEV_MODE` must never be set in production. The Worker fails closed: when `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` is empty and `DEV_MODE` is off, every request is rejected. Do not add a fallback that trusts a request header.
- `ADMIN_EMAILS` is a Worker secret (`npx wrangler secret put ADMIN_EMAILS`), not a file in the repository. Do not write admin addresses into the repository or into docs.
- `wrangler.jsonc` contains the production `database_id`, the Access team domain and the audience, all committed in this public repository. Change them only when the deployment itself changes.
- `.dev.vars` holds local values and is git-ignored. Never commit it or copy its contents into docs.
- The `view_as` cookie may only lower a role (`VIEW_AS_COOKIE` in `src/worker/auth.ts`). Keep that rule enforced on the server.

## Workflow

- Workflow form: `local-hub-source` (`metadata.workflow` in the mono root's `.hagicode/monospecs.yaml`). Commit on `main` and run `git push origin main`; the NAS hub relays to GitHub.
- Never push the `github` remote yourself, and never force-push.
