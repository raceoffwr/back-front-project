import { apiFetch } from '../api/transport'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { z } from 'zod'
import { messageFromError, parseResponse } from '../api/response'

const schema = z.discriminatedUnion('admin', [
  z.object({ secured: z.boolean(), admin: z.literal(true) }),
  z.object({ secured: z.literal(true), admin: z.literal(false), business_id: z.uuid(), business_name: z.string() }),
])
export type Session = z.infer<typeof schema>
type Props = { children: (session: Session, logout: () => void) => ReactNode }

export default function Access({children}: Props) {
  const [session, setSession] = useState<Session | null>(null)
  const [pending, setPending] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const expire = () => { setSession(null); setError('Сеанс завершён. Войдите ещё раз.') }
    window.addEventListener('crona-expired', expire)
    async function resume() {
      const response = await apiFetch('/api/session', {signal: controller.signal})
      if (response.status !== 401) {
        const data = schema.parse(await parseResponse(response))
        if (!controller.signal.aborted) setSession(data)
      }
    }
    resume().catch(e => { if (!controller.signal.aborted) setError(messageFromError(e)) })
      .finally(() => { if (!controller.signal.aborted) setPending(false) })
    return () => {
      controller.abort()
      window.removeEventListener('crona-expired', expire)
    }
  }, [])

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const token = String(new FormData(event.currentTarget).get('key')).trim()
    event.currentTarget.reset()
    setPending(true)
    setError('')
    try {
      const res = await apiFetch('/api/session', {method: 'POST', headers: {
        Authorization: 'Bearer ' + token, 'X-Crona-Request': '1',
      }})
      if (res.status === 401) throw new Error('Ключ не подошёл. Проверьте его и повторите вход.')
      setSession(schema.parse(await parseResponse(res)))
    } catch (e) { setError(messageFromError(e)) }
    finally { setPending(false) }
  }
  async function logout() {
    try {
      const res = await apiFetch('/api/session', {method: 'DELETE', headers: {'X-Crona-Request':'1'}})
      if (!res.ok) throw new Error('Не удалось выйти. Повторите попытку.')
      setSession(null)
      setError('')
      window.history.replaceState(null, '', '/')
    } catch (e) { setError(messageFromError(e)) }
  }
  if (session) return <>{error && <div role="alert" className="notice error-notice">{error}</div>}{children(session, logout)}</>
  return <main className="access-page">
    <section className="access-box">
      <div className="brand"><img src="/crona-logo.png" alt="Crona" /></div>
      <h1>Вход в систему</h1>
      <p>Используйте ключ, выданный администратором вашей компании.</p>
      <form onSubmit={login}>
        <label htmlFor="access-key">Ключ доступа</label>
        <input id="access-key" name="key" type="password" autoComplete="off" required disabled={pending}/>
        {error && <div role="alert" className="notice error-notice">{error}</div>}
        <button className="primary" disabled={pending}>{pending ? 'Подключение…' : 'Войти'}</button>
      </form>
    </section>
  </main>
}
