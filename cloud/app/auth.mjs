import {Buffer} from 'node:buffer'
import {createHash, pbkdf2, randomBytes, scrypt, timingSafeEqual} from 'node:crypto'
import {cloudAPI, readText} from './accounts.mjs'

const iterations = 600000
const lifetime = 12 * 60 * 60
const cookie = '__Host-crona-session'
const hash = text => createHash('sha256').update(text).digest('hex')
// Workers impose a separate PBKDF2 iteration ceiling. Keep the existing
// iteration column for PBKDF2 records and explicitly tag scrypt verifiers.
const scryptPrefix = '$scrypt$ln=14,r=8,p=5$'
const derive = (password,salt,rounds,prefix) => new Promise((resolve,reject)=>{
  const done=(e,value)=>e ? reject(e) : resolve(value)
  if (prefix===scryptPrefix) scrypt(password,salt,32,{N:16384,r:8,p:5},done)
  else pbkdf2(password,salt,rounds,32,'sha256',done)
})

function reply(status,body,token) {
  const headers = new Headers({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'})
  if (token!==undefined) headers.set('Set-Cookie',
    `${cookie}=${token}; Path=/; Max-Age=${token?lifetime:0}; Secure; HttpOnly; SameSite=Lax`)
  return Response.json(body,{status,headers})
}
const fail = (status,error) => reply(status,{error})

function currentToken(request) {
  const pair=(request.headers.get('Cookie') || '').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookie+'='))
  const value=pair?.slice(cookie.length+1)
  return value && /^[a-f0-9]{64}$/.test(value) ? value : null
}

// Both deployments supply the source separately. Never trust a client-supplied forwarding header.
async function permit(db,login,source,now) {
  const increment = key => db.prepare(`INSERT INTO crona_limits(scope,attempts,expires) VALUES(?,1,?)
    ON CONFLICT(scope) DO UPDATE SET attempts=attempts+1 RETURNING attempts`).bind(hash(key),now+300000)
  const [,ip,name] = await db.batch([
    db.prepare('DELETE FROM crona_limits WHERE expires<=?').bind(now),
    increment('source:'+source),increment('login:'+login),
  ])
  return ip.results[0].attempts<=90 && name.results[0].attempts<=12
}

async function startSession(request,db,register,source,algorithm) {
  const input = await readText(request,2048)
  let login,password
  try {
    const data=JSON.parse(input.text)
    login=data.login.trim().toLowerCase()
    password=data.password
  } catch {return fail(400,'Проверьте логин и пароль.')}
  if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(login))
    return fail(400,'Логин должен начинаться с буквы или цифры и содержать от 3 до 40 латинских букв, цифр, точек, дефисов или подчёркиваний.')
  if (typeof password!=='string' || password.length<12 || password.length>128 || !password.trim())
    return fail(400,'Используйте пароль длиной от 12 до 128 символов.')
  const now=Date.now()
  if (!await permit(db,login,source,now)) return fail(429,'Слишком много попыток. Попробуйте через пять минут.')
  const record=await db.prepare('SELECT * FROM crona_credentials WHERE login=?').bind(login).first()
  const salt=record?.salt ?? randomBytes(16).toString('hex')
  const useScrypt=record ? record.verifier.startsWith(scryptPrefix) : algorithm==='scrypt'
  const prefix=useScrypt?scryptPrefix:''
  const verifier=await derive(password,salt,record?.iterations ?? iterations,prefix)
  const id=record?.account_id ?? crypto.randomUUID()
  const token=randomBytes(32).toString('hex')
  const statements=[]
  if (register) {
    if (record) return fail(409,'Логин уже занят. Выберите другой или войдите.')
    statements.push(
      db.prepare(`INSERT INTO crona_accounts(id,subject,created_at)
        SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM crona_credentials WHERE login=?)`)
        .bind(id,'crona:'+id,new Date(now).toISOString(),login),
      db.prepare(`INSERT INTO crona_credentials(login,account_id,salt,verifier,iterations)
        SELECT ?,id,?,?,? FROM crona_accounts WHERE id=?`)
        .bind(login,salt,prefix+verifier.toString('hex'),iterations,id),
    )
  } else if (!record || !timingSafeEqual(verifier,Buffer.from(record.verifier.slice(prefix.length),'hex'))) {
    return fail(401,'Неверный логин или пароль.')
  }
  statements.push(
    db.prepare('DELETE FROM crona_sessions WHERE expires<=?').bind(now),
    db.prepare('DELETE FROM crona_sessions WHERE digest=?').bind(hash(currentToken(request)??'')),
    db.prepare(`INSERT INTO crona_sessions(digest,account_id,expires)
      SELECT ?,account_id,? FROM crona_credentials WHERE login=? AND account_id=?`)
      .bind(hash(token),now+lifetime*1000,login,id),
  )
  const saved=await db.batch(statements)
  if (!saved.at(-1).meta.changes) return fail(409,'Логин уже занят.')
  return reply(register?201:200,{account:id,login},token)
}

export async function dispatch(request,db,source='unknown',algorithm='pbkdf2') {
  const url = new URL(request.url)
  const {headers,method}=request
  if (headers.get('X-Crona-Request')!=='1' || (method!=='GET' && headers.get('Origin')!==url.origin) ||
      (headers.has('Sec-Fetch-Site') && headers.get('Sec-Fetch-Site')!=='same-origin'))
    return fail(403,'Откройте кабинет на сайте Crona.')
  const path=url.pathname
  if (path==='/api/cloud/login' || path==='/api/cloud/register') {
    if (method!=='POST' || headers.get('Content-Type')?.split(';')[0]!=='application/json')
      return fail(400,'Некорректный запрос.')
    return startSession(request,db,path.endsWith('/register'),source,algorithm)
  }
  const token=currentToken(request)
  if (path==='/api/cloud/logout' && method==='POST') {
    if (token) await db.prepare('DELETE FROM crona_sessions WHERE digest=?').bind(hash(token)).run()
    return reply(200,{ok:true},'')
  }
  if (!token) return fail(401,'Войдите в Crona.')
  const user=await db.prepare(`SELECT a.subject AS userId,c.login FROM crona_sessions s
    JOIN crona_accounts a ON a.id=s.account_id JOIN crona_credentials c ON c.account_id=a.id
    WHERE s.digest=? AND s.expires>?`).bind(hash(token),Date.now()).first()
  if (!user) return reply(401,{error:'Сеанс завершён. Войдите снова.'},'')
  return cloudAPI(request,db,user)
}
