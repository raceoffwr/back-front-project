import {createHash, randomBytes, timingSafeEqual} from 'node:crypto'
import {readText} from '../app/accounts.mjs'

// Completely separate from the private account database. Only the public
// report snapshot is available to this temporary, read-only identity.
const hash = value => createHash('sha256').update(value).digest()
const lifetime = 2 * 60 * 60 * 1000
const fail = (status,error) => Response.json({error},{status})

export function issueReview(login, expires) {
  // This is a random 144-bit demo ticket, never a user-chosen password.
  const password = 'demo-' + randomBytes(18).toString('base64url')
  return {password, config:{login, expires, digest:hash(password).toString('hex')}}
}

export function createReview({login,expires,digest}, snapshot) {
  if (!/^[a-z0-9._-]{3,40}$/.test(login) || !Number.isSafeInteger(expires) ||
      !/^[0-9a-f]{64}$/.test(digest)) throw Error('Invalid test account configuration')
  const identity = {account:crypto.randomUUID(),login}
  const [cafe] = snapshot['/api/businesses']
  const sessions = new Map()
  const denied = () => fail(401,'Войдите в тестовый кабинет.')
  return async request => {
    const url = new URL(request.url)
    const {method,headers} = request
    const path = url.pathname.slice('/api/review/'.length)
    if (headers.get('X-Crona-Request')!=='1' ||
        (method!=='GET' && headers.get('Origin')!==url.origin) ||
        (headers.has('Sec-Fetch-Site') && headers.get('Sec-Fetch-Site')!=='same-origin'))
      return fail(403,'Откройте тестовый кабинет со страницы Crona.')
    const now = Date.now()
    if (now>=expires) return fail(410,'Срок тестового доступа истёк.')
    for (const [key,end] of sessions) if (now>=end) sessions.delete(key)
    const token = headers.get('X-Crona-Review')
    if (path==='logout' && method==='POST') {
      sessions.delete(token)
      return Response.json({ok:true})
    }
    if (path==='login' && method==='POST') {
      if (headers.get('Content-Type')!=='application/json') return fail(400,'Проверьте данные для входа.')
      const input = await readText(request,1024)
      let data
      try {data=JSON.parse(input?.text)} catch {return fail(400,'Проверьте данные для входа.')}
      if (data?.login!==login || typeof data?.password!=='string' ||
          !timingSafeEqual(hash(data.password),Buffer.from(digest,'hex')))
        return fail(401,'Неверный логин или тестовый пароль.')
      const session = randomBytes(32).toString('hex')
      sessions.delete(token)
      if (sessions.size>=32) sessions.delete(sessions.keys().next().value)
      sessions.set(session,Math.min(expires,now+lifetime))
      return Response.json({...identity,session})
    }
    if (method!=='GET') return fail(403,'Тестовый кабинет доступен только для просмотра.')
    if (!sessions.has(token)) return denied()
    if (path==='account') return Response.json(identity)
    if (headers.get('X-Crona-Account')!==identity.account) return denied()
    if (path==='businesses') return Response.json([{...cafe,role:'viewer'}])
    const key = '/api/'+path+url.search
    if (path.startsWith('businesses/'+cafe.id+'/analytics/') && Object.hasOwn(snapshot,key))
      return Response.json(snapshot[key])
    return fail(404,'Выберите отчёт за 6, 7 или 8 декабря 2026 года.')
  }
}
