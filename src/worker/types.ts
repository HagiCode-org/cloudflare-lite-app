export type Role = 'user' | 'admin'
export type Status = 'open' | 'in_progress' | 'resolved' | 'closed'
export const STATUSES: Status[] = ['open', 'in_progress', 'resolved', 'closed']

export interface Bindings {
  DB: D1Database
  ACCESS_TEAM_DOMAIN: string
  ACCESS_AUD: string
  ADMIN_EMAILS?: string
  /** Local development only: trust the X-Dev-User header / DEV_USER_EMAIL instead of Access. */
  DEV_MODE?: string
  DEV_USER_EMAIL?: string
}

export interface CurrentUser {
  id: number
  email: string
  role: Role
}

/** The signed-in user. `role` is the effective role (an admin can view the app as a normal user); `actualRole` is the stored one. */
export interface Session extends CurrentUser {
  actualRole: Role
}

export interface Variables {
  user: Session
}
