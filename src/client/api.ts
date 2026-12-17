export interface Me { id: number; email: string; role: 'user' | 'admin'; actualRole: 'user' | 'admin'; devMode: boolean }
export interface TicketRow { id: number; title: string; status: string; author: string; created_at: string }
export interface TicketDetail extends TicketRow { body: string }
export interface CommentRow { id: number; body: string; author: string; author_role: string; created_at: string }

export const STATUS_LABEL: Record<string, string> = {
  open: 'Open',
  in_progress: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed',
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new Error((data as { error?: string }).error ?? `HTTP ${response.status}`)
  }
  return response.json() as Promise<T>
}

export const api = {
  me: () => request<Me>('/api/me'),
  viewAs: (mode: 'user' | 'admin') =>
    request('/api/view-as', { method: 'POST', body: JSON.stringify({ mode }) }),
  list: (before?: number, status?: string) => {
    const query = new URLSearchParams()
    if (before) query.set('before', String(before))
    if (status) query.set('status', status)
    return request<{ items: TicketRow[]; nextBefore: number | null }>(`/api/tickets?${query}`)
  },
  create: (title: string, body: string) =>
    request<{ id: number }>('/api/tickets', { method: 'POST', body: JSON.stringify({ title, body }) }),
  get: (id: number) => request<{ ticket: TicketDetail; comments: CommentRow[] }>(`/api/tickets/${id}`),
  comment: (id: number, body: string) =>
    request(`/api/tickets/${id}/comments`, { method: 'POST', body: JSON.stringify({ body }) }),
  setStatus: (id: number, status: string) =>
    request(`/api/tickets/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
}
