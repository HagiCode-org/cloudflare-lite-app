import { getCookie } from 'hono/cookie'
import { createMiddleware } from 'hono/factory'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import type { Bindings, CurrentUser, Role, Variables } from './types'

type JwksGetter = ReturnType<typeof createRemoteJWKSet>
const jwksCache = new Map<string, JwksGetter>()

function getJwks(teamDomain: string): JwksGetter {
  let jwks = jwksCache.get(teamDomain)
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`))
    jwksCache.set(teamDomain, jwks)
  }
  return jwks
}

export function parseAdminEmails(value: string): Set<string> {
  return new Set(
    value
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  )
}

/** Returns the verified e-mail address of the caller, or null when the request is not authenticated. */
export async function resolveEmail(request: Request, env: Bindings): Promise<string | null> {
  if (env.DEV_MODE === 'true') {
    const email = request.headers.get('X-Dev-User') ?? env.DEV_USER_EMAIL
    return email ? email.trim().toLowerCase() : null
  }

  // Fail closed when Access is not configured: never fall back to trusting a header.
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) {
    throw new Error('ACCESS_TEAM_DOMAIN and ACCESS_AUD must be set when DEV_MODE is off')
  }

  const token = request.headers.get('Cf-Access-Jwt-Assertion')
  if (!token) return null

  try {
    const { payload } = await jwtVerify(token, getJwks(env.ACCESS_TEAM_DOMAIN), {
      issuer: `https://${env.ACCESS_TEAM_DOMAIN}`,
      audience: env.ACCESS_AUD,
    })
    return typeof payload.email === 'string' ? payload.email.toLowerCase() : null
  } catch {
    return null
  }
}

export const VIEW_AS_COOKIE = 'view_as'

/** An admin may choose to view the app as a normal user. The cookie can only lower a role, never raise it. */
export function effectiveRole(actual: Role, viewAs: string | undefined): Role {
  return actual === 'admin' && viewAs === 'user' ? 'user' : actual
}

/** Finds or creates the user row, and keeps the stored role in step with ADMIN_EMAILS. */
export async function loadUser(db: D1Database, email: string, admins: Set<string>): Promise<CurrentUser> {
  const role: Role = admins.has(email) ? 'admin' : 'user'
  const existing = await db
    .prepare('SELECT id, email, role FROM users WHERE email = ?')
    .bind(email)
    .first<CurrentUser>()

  if (!existing) {
    const created = await db
      .prepare('INSERT INTO users (email, role) VALUES (?, ?) RETURNING id, email, role')
      .bind(email, role)
      .first<CurrentUser>()
    return created!
  }
  if (existing.role !== role) {
    await db.prepare('UPDATE users SET role = ? WHERE id = ?').bind(role, existing.id).run()
    return { ...existing, role }
  }
  return existing
}

export const requireUser = createMiddleware<{ Bindings: Bindings; Variables: Variables }>(async (c, next) => {
  const email = await resolveEmail(c.req.raw, c.env)
  if (!email) return c.json({ error: 'unauthenticated' }, 401)
  const user = await loadUser(c.env.DB, email, parseAdminEmails(c.env.ADMIN_EMAILS ?? ''))
  c.set('user', { ...user, role: effectiveRole(user.role, getCookie(c, VIEW_AS_COOKIE)), actualRole: user.role })
  await next()
})

export const requireAdmin = createMiddleware<{ Bindings: Bindings; Variables: Variables }>(async (c, next) => {
  if (c.get('user').role !== 'admin') return c.json({ error: 'forbidden' }, 403)
  await next()
})
