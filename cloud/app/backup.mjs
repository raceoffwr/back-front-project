const prefix = 'crona-v1/'
const keep = 7
const metadata = ['crona_accounts','crona_credentials','crona_businesses','crona_team','crona_imports']
const encoder = new TextEncoder()
const moscowDay = time => new Date(time + 3*3600000).toISOString().slice(0,10)
const reply = (data,status=200) => Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}})

export async function checksum(text) {
  const digest = await crypto.subtle.digest('SHA-256',encoder.encode(text))
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
}

async function save(bucket, key, data) {
  const text=JSON.stringify(data)
  const sha256=await checksum(text)
  await bucket.put(key,text,{sha256})
  const copy=await bucket.get(key)
  if (!copy || await checksum(await copy.text())!==sha256) throw Error('R2 readback failed')
  return {key,sha256}
}

async function load(bucket,key) {
  const object=await bucket.get(key)
  return object ? JSON.parse(await object.text()) : null
}

// Prune only completed archives, and only after publishing a new manifest.
// Unrelated objects in the bucket never fall under this prefix.
async function prune(bucket) {
  const listing=await bucket.list({prefix:prefix+'index/'})
  if (listing.truncated) throw Error('Archive index must be reviewed')
  const expired=listing.objects.map(o=>o.key).filter(k=>/^crona-v1\/index\/\d{4}-\d\d-\d\d\.json$/.test(k))
    .sort().reverse().slice(keep)
  for (const key of expired.slice(0,2)) {
    const dir=prefix+key.slice(-15,-5)+'/'
    const files=await bucket.list({prefix:dir,limit:900})
    if (files.objects.length) await bucket.delete(files.objects.map(o=>o.key))
    if (!files.truncated) await bucket.delete(key)
  }
}

async function begin(db,bucket,folder,now) {
  // All mutable metadata and the high-water mark are read in one D1 batch.
  // crona_parts is append-only. Later uploads will have larger rowids.
  const snapshot = await db.batch([
    ...metadata.map(table=>db.prepare('SELECT * FROM '+table)),
    db.prepare('SELECT count(*) n,coalesce(max(rowid),0) last FROM crona_parts'),
  ])
  const tables=Object.fromEntries(metadata.map((table,i)=>[table,snapshot[i].results]))
  const {n,last}=snapshot.at(-1).results[0]
  const root=await save(bucket,folder+'records.json',tables)
  return {format:2,started:new Date(now).toISOString(),root,parts:n,last,cursor:0,written:0,files:[]}
}

// One invocation does a bounded amount of work. Subsequent invocations
// continue the same immutable dataset even when more imports have arrived.
export async function snapshotStep(db,bucket,now=Date.now()) {
  const day=moscowDay(now)
  const key=prefix+'index/'+day+'.json'
  const folder=prefix+day+'/'
  const pending=folder+'progress.json'
  const complete=await load(bucket,key)
  if (complete) {
    await prune(bucket)
    return {status:'verified',day,finished:complete.finished,digest:await checksum(JSON.stringify(complete))}
  }
  const state=await load(bucket,pending) ?? await begin(db,bucket,folder,now)
  for (let i=0;i<5 && state.written<state.parts;i++) {
    const {results}=await db.prepare(`SELECT rowid AS seq,import_id,part,content FROM crona_parts
      WHERE rowid>? AND rowid<=? ORDER BY rowid LIMIT 4`).bind(state.cursor,state.last).all()
    if (!results.length) throw Error('Incomplete archive')
    const file=await save(bucket,folder+'parts-'+state.files.length+'.json',results)
    state.files.push(file)
    state.written+=results.length
    state.cursor=results.at(-1).seq
  }
  if (state.written<state.parts) {
    await save(bucket,pending,state)
    return {status:'continue',day}
  }
  if (state.written!==state.parts || state.cursor!==state.last) throw Error('Incomplete archive')
  const finished=new Date(now).toISOString()
  const manifest=await save(bucket,key,{...state,finished})
  await bucket.delete(pending)
  await prune(bucket)
  return {status:'verified',day,finished,digest:manifest.sha256}
}

// A service job must prove it can read the restricted D1 control table via
// the hosting control panel. No user account, business role or browser gets that
// capability. The challenge never appears in an HTTP response or backup.
export async function backupAPI(request,db,bucket) {
  const now=Date.now()
  const ticket=request.headers.get('X-Crona-Snapshot')
  if (request.method!=='POST' || !ticket || request.headers.has('Origin')) return reply({status:'denied'},403)
  if (ticket==='request') {
    await db.prepare(`INSERT INTO crona_backup_challenge(slot,nonce,expires)
      VALUES(1,?,?) ON CONFLICT(slot) DO UPDATE SET nonce=excluded.nonce,expires=excluded.expires
      WHERE expires<=? AND locked_until<=?`).bind(crypto.randomUUID(),now+120000,now,now).run()
    return reply({status:'challenge'},202)
  }
  if (!/^[0-9a-f-]{36}$/.test(ticket)) return reply({status:'denied'},403)
  const lock=crypto.randomUUID()
  const claimed=await db.prepare(`UPDATE crona_backup_challenge SET nonce=?,expires=0,locked_until=?
    WHERE slot=1 AND nonce=? AND expires>? AND locked_until<=?`).bind(lock,now+180000,ticket,now,now).run()
  if (!claimed.meta.changes) return reply({status:'denied'},403)
  try {
    return reply(await snapshotStep(db,bucket,now))
  } finally {
    await db.prepare("DELETE FROM crona_backup_challenge WHERE slot=1 AND nonce=?").bind(lock).run()
  }
}
