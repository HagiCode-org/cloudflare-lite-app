# cloudflare-lite-app

[简体中文](./README_cn.md)

A repository for validating one approach: building a lightweight app with a database, built and run entirely on Cloudflare.

The app runs, stores its data and is deployed inside the Cloudflare platform, with no other cloud involved. The main purpose of this repository is to check whether this combination is enough for simple apps, and to collect reusable practice.

## Goals

- Validate that Cloudflare alone can host a lightweight app with a database
- Record the conclusions and pitfalls found while building, deploying and using it

## What is in it now: a ticket system

Built for a team of up to 50 people, running entirely within Cloudflare's Free plan.

| Part | Choice |
| --- | --- |
| Front end | Vite + React, served as Workers Static Assets |
| Back end | Hono, running in the same Worker (only `/api/*` runs Worker code) |
| Database | D1 (`users`, `tickets`, `comments`) |
| Sign-in | Cloudflare Access, with GitHub as the identity provider (Google can be added) |
| Permissions | Controlled by the app: the Worker verifies the Access JWT and reads the e-mail address; addresses in `ADMIN_EMAILS` are admins, everyone else is a normal user |

- Normal users: submit tickets, view their own tickets, comment.
- Admins: view all tickets (filter by status), change the status, reply.
- A normal user who asks for someone else's ticket gets a 404, so ticket numbers do not leak.
- An admin can press "View as user" to see and use the app exactly as a normal user would, and "Back to admin view" to return. This is enforced on the server by a `view_as` cookie that can only lower a role, so while it is set the admin cannot see other people's tickets or change statuses.
- "Sign out" ends the Cloudflare Access session through `/cdn-cgi/access/logout`. It does not sign you out of GitHub, so signing in again may log you straight back in. To switch to another GitHub account, sign out of GitHub too.

### Layout

```
src/worker/   Hono API and Access JWT verification (auth.ts)
src/client/   React front end
migrations/   D1 migrations
test/         Unit tests for JWT verification
wrangler.jsonc
```

### Local development

```bash
pnpm install
cp .dev.vars.example .dev.vars        # The X-Dev-User header is only trusted when DEV_MODE=true. Never set it in production.
pnpm db:migrate:local
pnpm dev                              # http://localhost:5173
pnpm test
```

There is no Access locally. With `DEV_MODE=true`, `DEV_USER_EMAIL` stands in for the signed-in user, and the request header `X-Dev-User: alice@example.com` switches to someone else. For example:

```bash
curl -H 'X-Dev-User: alice@example.com' http://localhost:5173/api/me
```

### Deployment

The app is deployed at `tickets.hagicode.com` (custom domain, `workers_dev` turned off). The D1 database `cloudflare-lite-app` has been created and migrated. A signed-out request to any path is redirected by Access to its sign-in page.

- Access signs people in with GitHub only (the one-time e-mail PIN is not allowed on this application), and the policy allows only listed e-mail addresses. GitHub must return a primary e-mail that matches the list.
- To set GitHub up on a new account: create a GitHub OAuth App (callback `https://<team>.cloudflareaccess.com/cdn-cgi/access/callback`), add GitHub as an identity provider in Zero Trust, and put it in the Access application's `allowed_idps`.
- `ADMIN_EMAILS` is a Worker secret, not a file in the repository: `npx wrangler secret put ADMIN_EMAILS`.
- Deploy with `wrangler login`, then `pnpm deploy`. `cf deploy` would need the project migrated to `cloudflare.config.ts`, which does not work with Vite plugin 1.x.

### Database safety

The production D1 database holds real data. A mistake with any of the operations below affects production directly, so read this table before you run them.

| Operation | Risk | Before you run it |
| --- | --- | --- |
| `cf d1 delete <uuid>` | The whole database is deleted at once, with no recycle bin. Time Travel disappears with it | Export a backup first. Confirm the database name (`cloudflare-lite-app` in production) and its `uuid` with the owner |
| `pnpm db:migrate:remote` / `cf d1 migrations apply <uuid>` | The migration runs on the production database, which may be briefly unavailable. Migrations that `DROP`, `ALTER` or change constraints cannot be undone automatically | Run `pnpm db:migrate:local` first. Note a Time Travel restore point: `cf d1 time-travel get-bookmark <uuid>`. Only add new files, and never edit a `migrations/*.sql` that has already run |
| Any `wrangler d1` command with `--remote` | Reads and writes production directly | Check whether the command has `--remote`. Use `--local` day to day |
| `cf d1 query <uuid> --sql "UPDATE/DELETE ..."` | Changes production data directly | Always include a `WHERE`, and run a `SELECT` with the same condition first to see how many rows it touches |

Recovery after a mistake: Time Travel can restore the database to an earlier point in time (7 days on the Free plan, 30 days on a paid plan; check the official documentation):

```bash
cf d1 time-travel get-bookmark <uuid>                 # The current position. Note it before you start
cf d1 time-travel restore <uuid> --bookmark <bookmark> # Or --timestamp <ISO 8601 time>. Add --dry-run first
```

There is no long-term backup yet. Data older than the retention window cannot be recovered.

When `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` is empty and `DEV_MODE` is off, the Worker rejects every request (it fails closed) instead of falling back to trusting a request header.

## License

This project is released under the [Apache-2.0](./LICENSE) license.
