import { Hono } from 'hono'
import { deleteCookie, setCookie } from 'hono/cookie'
import { requireAdmin, requireUser, VIEW_AS_COOKIE } from './auth'
import { STATUSES, type Bindings, type Status, type Variables } from './types'

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>()

const PAGE_SIZE = 20
const MAX_TITLE = 120
const MAX_BODY = 5000

app.get('/api/health', (c) => c.json({ ok: true }))

app.use('/api/*', requireUser)

app.get('/api/me', (c) => c.json({ ...c.get('user'), devMode: c.env.DEV_MODE === 'true' }))

// Lets a real admin look at the app as a normal user (and back). It is enforced here, not just in the page:
// while the cookie is set, every endpoint treats the admin as a normal user.
app.post('/api/view-as', async (c) => {
  if (c.get('user').actualRole !== 'admin') return c.json({ error: 'forbidden' }, 403)
  const input = await c.req.json<{ mode?: string }>().catch(() => null)
  if (input?.mode === 'user') {
    setCookie(c, VIEW_AS_COOKIE, 'user', { path: '/', httpOnly: true, sameSite: 'Lax', secure: c.env.DEV_MODE !== 'true' })
  } else if (input?.mode === 'admin') {
    deleteCookie(c, VIEW_AS_COOKIE, { path: '/' })
  } else {
    return c.json({ error: 'mode must be "user" or "admin"' }, 400)
  }
  return c.json({ ok: true })
})

// List tickets. Users see their own; admins see all and may filter by status. Pages by id (newest first).
app.get('/api/tickets', async (c) => {
  const user = c.get('user')
  const before = Number(c.req.query('before')) || Number.MAX_SAFE_INTEGER
  const status = c.req.query('status')

  const where: string[] = ['t.id < ?']
  const params: (string | number)[] = [before]
  if (user.role !== 'admin') {
    where.push('t.user_id = ?')
    params.push(user.id)
  }
  if (status) {
    if (!STATUSES.includes(status as Status)) return c.json({ error: 'invalid status' }, 400)
    where.push('t.status = ?')
    params.push(status)
  }

  const { results } = await c.env.DB.prepare(
    `SELECT t.id, t.title, t.status, t.created_at, t.updated_at, u.email AS author
       FROM tickets t JOIN users u ON u.id = t.user_id
      WHERE ${where.join(' AND ')}
      ORDER BY t.id DESC LIMIT ?`,
  )
    .bind(...params, PAGE_SIZE + 1)
    .all()

  const hasMore = results.length > PAGE_SIZE
  const items = hasMore ? results.slice(0, PAGE_SIZE) : results
  return c.json({ items, nextBefore: hasMore ? items[items.length - 1].id : null })
})

app.post('/api/tickets', async (c) => {
  const user = c.get('user')
  const input = await c.req.json<{ title?: string; body?: string }>().catch(() => null)
  const title = input?.title?.trim()
  const body = input?.body?.trim()
  if (!title || !body) return c.json({ error: 'title and body are required' }, 400)
  if (title.length > MAX_TITLE || body.length > MAX_BODY) return c.json({ error: 'title or body too long' }, 400)

  const created = await c.env.DB.prepare('INSERT INTO tickets (user_id, title, body) VALUES (?, ?, ?) RETURNING id')
    .bind(user.id, title, body)
    .first<{ id: number }>()
  return c.json({ id: created!.id }, 201)
})

// Loads a ticket the caller may see: the owner or an admin. Returns null otherwise (404, so ids do not leak).
async function loadTicket(c: { env: Bindings; get: (k: 'user') => Variables['user'] }, id: number) {
  const user = c.get('user')
  const ticket = await c.env.DB.prepare(
    `SELECT t.id, t.user_id, t.title, t.body, t.status, t.created_at, t.updated_at, u.email AS author
       FROM tickets t JOIN users u ON u.id = t.user_id WHERE t.id = ?`,
  )
    .bind(id)
    .first<{ user_id: number } & Record<string, unknown>>()
  if (!ticket || (user.role !== 'admin' && ticket.user_id !== user.id)) return null
  const { user_id: _owner, ...visible } = ticket
  return visible
}

app.get('/api/tickets/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const ticket = await loadTicket(c, id)
  if (!ticket) return c.json({ error: 'not found' }, 404)
  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.body, c.created_at, u.email AS author, u.role AS author_role
       FROM comments c JOIN users u ON u.id = c.user_id WHERE c.ticket_id = ? ORDER BY c.id`,
  )
    .bind(id)
    .all()
  return c.json({ ticket, comments: results })
})

app.post('/api/tickets/:id/comments', async (c) => {
  const id = Number(c.req.param('id'))
  const ticket = await loadTicket(c, id)
  if (!ticket) return c.json({ error: 'not found' }, 404)
  const input = await c.req.json<{ body?: string }>().catch(() => null)
  const body = input?.body?.trim()
  if (!body || body.length > MAX_BODY) return c.json({ error: 'body is required and must be short' }, 400)

  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO comments (ticket_id, user_id, body) VALUES (?, ?, ?)').bind(id, c.get('user').id, body),
    c.env.DB.prepare("UPDATE tickets SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").bind(id),
  ])
  return c.json({ ok: true }, 201)
})

// Only admins change the status.
app.patch('/api/tickets/:id', requireAdmin, async (c) => {
  const id = Number(c.req.param('id'))
  const input = await c.req.json<{ status?: string }>().catch(() => null)
  if (!input?.status || !STATUSES.includes(input.status as Status)) return c.json({ error: 'invalid status' }, 400)
  const result = await c.env.DB.prepare(
    "UPDATE tickets SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?",
  )
    .bind(input.status, id)
    .run()
  if (!result.meta.changes) return c.json({ error: 'not found' }, 404)
  return c.json({ ok: true })
})

app.onError((error, c) => {
  console.error(error)
  return c.json({ error: 'internal error' }, 500)
})

export default app
