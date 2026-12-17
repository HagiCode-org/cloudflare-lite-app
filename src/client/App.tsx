import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, STATUS_LABEL, type CommentRow, type Me, type TicketDetail, type TicketRow } from './api'

export function App() {
  const [me, setMe] = useState<Me | null>(null)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<number | null>(null)

  const loadMe = useCallback(() => api.me().then(setMe, (e: Error) => setError(e.message)), [])
  useEffect(() => {
    loadMe()
  }, [loadMe])

  async function switchView(mode: 'user' | 'admin') {
    await api.viewAs(mode)
    setSelected(null)
    await loadMe()
  }

  // Ends the Cloudflare Access session. Reset the admin's "view as user" choice first so the next sign-in starts clean.
  async function signOut() {
    if (me?.actualRole === 'admin') await api.viewAs('admin').catch(() => undefined)
    window.location.href = '/cdn-cgi/access/logout'
  }

  if (error) return <main><p className="error">Cannot load your account: {error}</p></main>
  if (!me) return <main><p>Loading…</p></main>

  return (
    <main>
      <header>
        <h1>Tickets</h1>
        <span className="who">
          {me.email} <b className={`badge role-${me.role}`}>{me.role}</b>
          {me.actualRole === 'admin' && (
            <button onClick={() => switchView(me.role === 'admin' ? 'user' : 'admin')}>
              {me.role === 'admin' ? 'View as user' : 'Back to admin view'}
            </button>
          )}
          {!me.devMode && <button onClick={signOut}>Sign out</button>}
        </span>
      </header>
      {me.actualRole === 'admin' && me.role === 'user' && (
        <p className="notice">You are an admin viewing the app as a normal user. You see only your own tickets and cannot change statuses.</p>
      )}
      {selected === null ? (
        <TicketList me={me} onOpen={setSelected} />
      ) : (
        <TicketView id={selected} me={me} onBack={() => setSelected(null)} />
      )}
    </main>
  )
}

function TicketList({ me, onOpen }: { me: Me; onOpen: (id: number) => void }) {
  const [items, setItems] = useState<TicketRow[]>([])
  const [next, setNext] = useState<number | null>(null)
  const [status, setStatus] = useState('')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(
    async (before?: number) => {
      const page = await api.list(before, status || undefined)
      setItems((old) => (before ? [...old, ...page.items] : page.items))
      setNext(page.nextBefore)
    },
    [status],
  )

  useEffect(() => {
    load().catch((e: Error) => setError(e.message))
  }, [load])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    try {
      await api.create(title, body)
      setTitle('')
      setBody('')
      await load()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <>
      {me.role === 'user' && (
        <form onSubmit={submit}>
          <h2>New ticket</h2>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" maxLength={120} required />
          <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="What do you need?" rows={4} required />
          <button>Submit</button>
        </form>
      )}
      {error && <p className="error">{error}</p>}
      <h2>{me.role === 'admin' ? 'All tickets' : 'My tickets'}</h2>
      {me.role === 'admin' && (
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          {Object.entries(STATUS_LABEL).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      )}
      <ul className="list">
        {items.map((t) => (
          <li key={t.id}>
            <button className="link" onClick={() => onOpen(t.id)}>#{t.id} {t.title}</button>
            <span className={`badge status-${t.status}`}>{STATUS_LABEL[t.status]}</span>
            {me.role === 'admin' && <small>{t.author}</small>}
          </li>
        ))}
        {items.length === 0 && <li>No tickets yet.</li>}
      </ul>
      {next && <button onClick={() => load(next)}>Load more</button>}
    </>
  )
}

function TicketView({ id, me, onBack }: { id: number; me: Me; onBack: () => void }) {
  const [data, setData] = useState<{ ticket: TicketDetail; comments: CommentRow[] } | null>(null)
  const [reply, setReply] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(() => api.get(id).then(setData, (e: Error) => setError(e.message)), [id])
  useEffect(() => { load() }, [load])

  async function send(event: FormEvent) {
    event.preventDefault()
    await api.comment(id, reply)
    setReply('')
    await load()
  }

  async function changeStatus(status: string) {
    await api.setStatus(id, status)
    await load()
  }

  if (error) return <><button onClick={onBack}>Back</button><p className="error">{error}</p></>
  if (!data) return <p>Loading…</p>
  const { ticket, comments } = data

  return (
    <>
      <button onClick={onBack}>← Back</button>
      <h2>#{ticket.id} {ticket.title}</h2>
      <p><small>{ticket.author} · {new Date(ticket.created_at).toLocaleString()}</small></p>
      {me.role === 'admin' ? (
        <select value={ticket.status} onChange={(e) => changeStatus(e.target.value)}>
          {Object.entries(STATUS_LABEL).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      ) : (
        <span className={`badge status-${ticket.status}`}>{STATUS_LABEL[ticket.status]}</span>
      )}
      <p className="body">{ticket.body}</p>
      <h3>Comments</h3>
      <ul className="list">
        {comments.map((c) => (
          <li key={c.id}>
            <small>{c.author} {c.author_role === 'admin' && <b className="badge role-admin">admin</b>}</small>
            <p className="body">{c.body}</p>
          </li>
        ))}
      </ul>
      <form onSubmit={send}>
        <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={3} placeholder="Add a comment" required />
        <button>Comment</button>
      </form>
    </>
  )
}
