import {teamAPI} from './team.mjs'

// The only identity input is the principal resolved by the server session.
// A browser-supplied account ID is a stale-tab guard, never a credential.
const kinds = new Set(['cafe', 'receipts', 'cashier-shifts', 'visitors', 'service', 'recipes', 'stock', 'metrics'])
const maxBytes = 8 * 1024 * 1024
const noStore = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin' }
const json = (body, status = 200) => Response.json(body, { status, headers: noStore })
const fail = (status, error) => json({error}, status)
const missing = () => fail(404, 'Запись не найдена в этом кабинете.')
const conflict = () => fail(409, 'Данные уже изменились. Обновите страницу и повторите действие.')
const invalid = () => fail(400, 'Проверьте параметры запроса и содержимое файла.')
const mayRead = `(b.account_id=? OR EXISTS
  (SELECT 1 FROM crona_team t WHERE t.business_id=b.id AND t.account_id=?))`

export async function readText(request, limit) {
  if (!request.body || Number(request.headers.get('Content-Length')) > limit) return null
  const stream = request.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0, text = ''
  try {
    for (;;) {
      const {done, value} = await stream.read()
      if (done) break
      size += value.byteLength
      if (size > limit) { await stream.cancel(); return null }
      text += decoder.decode(value, {stream:true})
    }
    text += decoder.decode()
    return !text.trim() || text.includes('\0') ? null : { text, size }
  } catch { return null }
}

function validFile(text, format, received, kind) {
  if (format === 'text/csv' && kind !== 'cafe') return text.includes('\n') && text.split('\n',1)[0].includes(',')
  if (format !== 'application/json') return false
  try {
    const rows = JSON.parse(text)
    if (kind === 'cafe') {
      if (!Array.isArray(rows) || rows.length !== received) return false
      const validId = id => typeof id === 'string' && id.trim().length > 0 && !id.includes('\0') && new TextEncoder().encode(id).length <= 128
      const validTime = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value))
      const firstShift = rows.findIndex(row => typeof row?.cashier_id === 'string')
      return firstShift > 0 && rows.every((row,i) => row && Object.keys(row).length===3 && (i < firstShift
        ? validId(row.external_id) && validTime(row.sold_at) && Number.isSafeInteger(row.amount_kopecks)
          && row.amount_kopecks>0 && row.amount_kopecks<=2147483647
        : validId(row.cashier_id) && validTime(row.starts_at) && validTime(row.ends_at)
          && Date.parse(row.starts_at)<=Date.parse(row.ends_at) && row.starts_at!==row.ends_at))
    }
    return Array.isArray(rows) && rows.length === received &&
      rows.every(row => row && typeof row === 'object' && !Array.isArray(row))
  } catch { return false }
}

// Store immutable UTF-8 fragments. Even 3 bytes per code unit fits a D1 row.
function fragments(text) {
  const result = []
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 384000, text.length)
    if (/[\uD800-\uDBFF]/.test(text[end-1])) end--
    result.push(text.slice(start, end))
    start = end
  }
  return result
}

async function append(request, db, owner, business, kind, now) {
  if (business.role!=='owner' && business.role!=='editor')
    return fail(403,'Для загрузки данных нужна роль редактора или владельца.')
  const format = request.headers.get('Content-Type')?.split(';')[0]
  const received = Number(request.headers.get('X-Crona-Received'))
  const inserted = Number(request.headers.get('X-Crona-Inserted'))
  const base = Number(request.headers.get('X-Crona-Version') ?? -1)
  if (!kinds.has(kind) || !Number.isInteger(received) || !Number.isInteger(inserted) ||
      received > 5000 || inserted < 1 || inserted > received || !Number.isSafeInteger(base) || base < 0) return invalid()
  if (base !== business.version) return conflict()
  const file = await readText(request, maxBytes)
  if (!file || !validFile(file.text, format, received, kind)) return invalid()
  const id = crypto.randomUUID()
  // The version, owner and storage checks run inside the same transaction as the parts.
  // A losing writer inserts neither a journal row nor fragments.
  const statements = [db.prepare(`INSERT INTO crona_imports
    (id,business_id,position,kind,format,bytes,received,inserted,imported_at)
    SELECT ?,b.id,?,?,?,?,?,?,? FROM crona_businesses b
    WHERE b.id=? AND (b.account_id=? OR EXISTS
      (SELECT 1 FROM crona_team t WHERE t.business_id=b.id AND t.account_id=? AND t.role='editor'))
    AND (SELECT count(*) FROM crona_imports WHERE business_id=b.id)=?
    AND (SELECT coalesce(sum(bytes),0) FROM crona_imports WHERE business_id=b.id)+?<=33554432
    AND ?<500`).bind(id, base+1, kind, format, file.size, received, inserted, now,
      business.id, owner, owner, base, file.size, base)]
  for (const [part, data] of fragments(file.text).entries()) {
    statements.push(db.prepare(`INSERT INTO crona_parts (import_id,part,content)
      SELECT id,?,? FROM crona_imports WHERE id=? AND business_id=?`).bind(part,data,id,business.id))
  }
  const [result] = await db.batch(statements)
  if (!result.meta.changes) {
    if (base>=500 || business.used + file.size > 33554432)
      return fail(413, 'Достигнут лимит компании — 32 МиБ или 500 загрузок.')
    return conflict()
  }
  return json({id, version:base+1, imported_at:now}, 201)
}

export async function cloudAPI(request, db, principal) {
  const url = new URL(request.url)
  const path = url.pathname.slice('/api/cloud/'.length)
  const {method, headers} = request
  if (!principal?.userId || !principal.login) return fail(401, 'Войдите в Crona.')
  if (headers.get('X-Crona-Request') !== '1' ||
      (method !== 'GET' && headers.get('Origin') !== url.origin) ||
      (headers.has('Sec-Fetch-Site') && headers.get('Sec-Fetch-Site') !== 'same-origin'))
    return fail(403, 'Откройте кабинет на сайте Crona.')
  const now = new Date().toISOString()
  const account = await db.prepare('SELECT id FROM crona_accounts WHERE subject=?').bind(principal.userId).first()
  if (path === 'account' && method==='GET' && account)
    return json({account:account.id,login:principal.login})
  if (!account || headers.get('X-Crona-Account') !== account.id)
    return fail(401, 'Кабинет изменился. Войдите снова.')
  const owner = account.id
  if (path.startsWith('invitations') || path.includes('/team'))
    return teamAPI({path,method,request,db,principal,owner,now,json,fail,invalid,missing,readText})
  if (path === 'businesses' && method === 'GET') {
    const list = await db.prepare(`SELECT b.id,b.name,b.created_at,CASE WHEN b.account_id=? THEN 'owner' ELSE t.role END role,
      coalesce((SELECT imported_at FROM crona_imports WHERE business_id=b.id ORDER BY position DESC LIMIT 1),b.created_at) updated_at
      FROM crona_businesses b LEFT JOIN crona_team t ON t.business_id=b.id AND t.account_id=?
      WHERE b.account_id=? OR t.id IS NOT NULL ORDER BY b.created_at DESC`).bind(owner,owner,owner).all()
    return json(list.results)
  }
  if (path === 'businesses' && method === 'POST') {
    const body = await readText(request, 2048)
    let name
    try { name = JSON.parse(body.text).name.trim() } catch { return invalid() }
    if (!name || name.length>200 || /[\x00-\x1f\x7f]/.test(name)) return invalid()
    const id = crypto.randomUUID()
    const saved = await db.prepare(`INSERT INTO crona_businesses (id,account_id,name,created_at)
      SELECT ?,?,?,? WHERE (SELECT count(*) FROM crona_businesses WHERE account_id=?)<20
      ON CONFLICT(account_id,name) DO NOTHING`).bind(id,owner,name,now,owner).run()
    if (!saved.meta.changes) return fail(409, 'Проверьте название. Оно должно быть уникальным. В кабинете может быть до 20 компаний.')
    return json({id,name,role:'owner',created_at:now,updated_at:now},201)
  }

  const match = /^businesses\/([a-f0-9-]{36})\/imports(?:\/([a-z0-9-]+))?$/.exec(path)
  if (!match) return missing()
  const [,id, sub] = match
  const business = await db.prepare(`SELECT b.id,b.name,b.created_at, count(i.id) version, coalesce(sum(i.bytes),0) used,
    CASE WHEN b.account_id=? THEN 'owner' ELSE t.role END role
    FROM crona_businesses b LEFT JOIN crona_imports i ON b.id=i.business_id
    LEFT JOIN crona_team t ON t.business_id=b.id AND t.account_id=?
    WHERE b.id=? AND (b.account_id=? OR t.id IS NOT NULL) GROUP BY b.id`).bind(owner,owner,id,owner).first()
  if (!business) return missing()
  if (method === 'POST') return append(request, db, owner, business, sub, now)
  if (method !== 'GET') return missing()
  if (!sub) {
    const rows = await db.prepare(`SELECT i.id,position,kind,format,received,inserted,imported_at,bytes
      FROM crona_imports i JOIN crona_businesses b ON b.id=i.business_id
      WHERE b.id=? AND ${mayRead} ORDER BY position`).bind(id,owner,owner).all()
    return json({business, imports:rows.results})
  }
  const chunks = await db.prepare(`SELECT p.content FROM crona_parts p
    JOIN crona_imports i ON i.id=p.import_id JOIN crona_businesses b ON b.id=i.business_id
    WHERE ${mayRead} AND b.id=? AND i.id=? ORDER BY p.part`).bind(owner,owner,id,sub).all()
  if (!chunks.results.length) return missing()
  return new Response(chunks.results.map(row=>row.content).join(''),{
    headers:{...noStore, 'Content-Type':'text/plain; charset=utf-8','Content-Disposition':'attachment'}
  })
}
