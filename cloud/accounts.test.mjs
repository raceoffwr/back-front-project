import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {openDB} from './runtime/sqlite.mjs'
import {dispatch} from './app/auth.mjs'
import {cloudAPI} from './app/accounts.mjs'
import {backupAPI,snapshotStep} from './app/backup.mjs'
import {restore} from './restore.mjs'
import {mkdtempSync, rmSync, existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

// A fresh, offline SQLite DB per test with the subset of D1 used by the Worker.
// The browser suite separately exercises the real D1 binding in local Wrangler.
function fixture() {
  const {sqlite,db}=openDB(':memory:')
  const origin='https://crona.test'
  const call=(user,path,body,headers={})=>cloudAPI(new Request(origin+'/api/cloud/'+path,{
    method:body===undefined?'GET':'POST',body,headers:{
      'X-Crona-Request':'1',Origin:origin,'Content-Type':'application/json',
      'X-Crona-Account':user?.id ?? '',...headers,
    },
  }), db, user ? {userId:user.subject,login:user.login}:null)
  async function register(subject) {
    const login='id_'+subject
    const id=subject.padEnd(36,'0')
    sqlite.prepare("INSERT OR IGNORE INTO crona_accounts VALUES (?,?,?)").run(id,subject,new Date().toISOString())
    sqlite.prepare("INSERT OR IGNORE INTO crona_credentials VALUES (?,?,?,?,?)").run(login,id,'salt','test',600000)
    return {subject,id,login}
  }
  async function create(user) {
    const response=await call(user,'businesses',JSON.stringify({name:'Кафе'}))
    assert.equal(response.status,201)
    const {id}=await response.json()
    return 'businesses/'+id+'/imports'
  }
  return {call,register,create,sqlite,db}
}

const headers={'X-Crona-Version':'0','X-Crona-Received':'1','X-Crona-Inserted':'1'}
const file = readFileSync(new URL('../frontend/demo/example-receipt.json',import.meta.url),'utf8')

test('Separate principals and stale account header',async()=>{
  const {call,register,create}=fixture()
  assert.equal((await call(null,'account','')).status,401)
  const a=await register('a'), b=await register('b')
  assert.notEqual(a.id,b.id)
  assert.deepEqual(await register('a'),a)
  const root=await create(a)
  const result=await call(a,root+'/receipts',file,headers)
  assert.equal(result.status,201)
  const {id}=await result.json()
  assert.deepEqual(await (await call(b,'businesses')).json(),[])
  assert.equal((await call(b,root)).status,404)
  assert.equal((await call(b,root+'/'+id)).status,404)
  assert.equal((await call(b,root+'/receipts',file,headers)).status,404)
  assert.equal((await call({...b,id:a.id},root)).status,401)
  assert.equal((await call(null,root)).status,401)
  assert.equal((await call(a,root+'/receipts',file,{...headers,Origin:'https://other.test'})).status,403)
  assert.equal((await call(a,'businesses',undefined,{'X-Crona-Request':''})).status,403)
  assert.equal((await call(a,root)).headers.get('Cache-Control'),'private, no-store')
  assert.equal(await (await call(a,root+'/'+id)).text(),file)
  const other=await create(b)
  assert.notEqual(other,root)
  assert.equal((await call(b,other+'/'+id)).status,404)
})

test('Two writers at one version commit only one file, including its parts',async()=>{
  const {call,register,create,sqlite}=fixture()
  const a=await register('a'), root=await create(a)
  const data=JSON.stringify([{label:'б'.repeat(383988)+'☕️🍵'+'я'.repeat(750000)}])
  const responses=await Promise.all([1,2].map(()=>call(a,root+'/receipts',data,headers)))
  assert.deepEqual(responses.map(r=>r.status).sort(),[201,409])
  const {imports}=await (await call(a,root)).json()
  assert.equal(imports.length,1)
  assert.equal(sqlite.prepare('SELECT count(*) n FROM crona_parts').get().n,3)
  assert.equal(await (await call(a,root+'/'+imports[0].id)).text(),data)
  assert.equal((await call(a,root+'/receipts',file,{...headers,'X-Crona-Version':'1'})).status,201)
})

test('Malformed and oversized requests leave an empty journal',async()=>{
  const {call,register,create}=fixture()
  const a=await register('a'), root=await create(a)
  for(const body of ['','[]','bad JSON','[1]',' '.repeat(8388609)]) {
    assert.equal((await call(a,root+'/receipts',body,headers)).status,400)
  }
  assert.equal((await call(a,root+'/other',file,headers)).status,400)
  assert.equal((await call(a,'businesses','{"name":""}')).status,400)
  assert.equal((await call(a,'businesses','{"name":"Кафе"}')).status,409)
  assert.deepEqual((await (await call(a,root)).json()).imports,[])
})
test('Invitations bind to registered login, then account, roles and revocations are enforced',async()=>{
  const {call,create,register}=fixture()
  const owner=await register('manager')
  const member=await register('barista')
  const stranger=await register('third')
  const root=await create(owner)
  const team=root.replace('/imports','/team')
  const action=(who,where,data)=>call(who,where,JSON.stringify(data))
  const invite={login:member.login.toUpperCase(),name:'Анна',role:'viewer'}
  assert.equal((await action(owner,team,{...invite,role:'owner'})).status,400)
  assert.equal((await action(owner,team,invite)).status,201)
  assert.equal((await action(owner,team,invite)).status,409)
  assert.equal((await call(member,root)).status,404)
  const [pending]=await (await call(member,'invitations')).json()
  const invitation='invitations/'+pending.id
  const accept={action:'accept',revision:pending.revision}
  assert.equal((await action(stranger,invitation,accept)).status,409)
  assert.equal((await action(member,invitation,accept)).status,200)
  assert.equal((await action(member,invitation,accept)).status,409)
  assert.equal((await (await call(member,'businesses')).json())[0].role,'viewer')
  assert.equal((await call(member,team)).status,404)
  assert.equal((await call(member,root+'/receipts',file,headers)).status,403)
  const grant=team+'/'+pending.id
  const edit={role:'editor',action:'role',revision:2}
  assert.equal((await action(member,grant,edit)).status,404)
  assert.equal((await action(owner,grant,{...edit,role:'owner'})).status,400)
  assert.equal((await action(owner,grant,edit)).status,200)
  assert.equal((await action(owner,grant,edit)).status,409)
  const upload=await call(member,root+'/receipts',file,headers)
  assert.equal(upload.status,201)
  const {id}=await upload.json()
  assert.equal(await (await call(member,root+'/'+id)).text(),file)
  assert.equal((await action(member,team,invite)).status,404)
  assert.equal((await action(owner,grant,{action:'revoke',revision:3})).status,200)
  assert.equal((await call(member,root+'/'+id)).status,404)
  assert.equal((await call(member,root)).status,404)
  assert.deepEqual(await (await call(member,'businesses')).json(),[])
  assert.equal(await (await call(owner,root+'/'+id)).text(),file)
  await action(owner,team,invite)
  const [second]=await (await call(member,'invitations')).json()
  assert.equal((await action(member,'invitations/'+second.id,{action:'decline',revision:1})).status,200)
  assert.deepEqual(await (await call(owner,team)).json(),[])
})

function storage() {
  const values=new Map()
  return {
    values,
    async put(key,value) { values.set(key,value) },
    async get(key) { return values.has(key)?{text:async()=>values.get(key)}:null },
    async delete(keys) { for(const key of [keys].flat()) values.delete(key) },
    async list({prefix}) { return {objects:Array.from(values.keys()).filter(k=>k.startsWith(prefix)).map(key=>({key}))} },
  }
}

test('Snapshot requires an unexpired single-use D1 challenge. Restore checks digest, data and foreign keys',async()=>{
  const {db,call,register,create,sqlite}=fixture()
  const owner=await register('owner')
  const root=await create(owner)
  await call(owner,root+'/receipts',file,headers)
  await register('anna')
  await call(owner,root.replace('/imports','/team'),JSON.stringify({name:'Anna',login:'id_anna',role:'editor'}))
  const r2=storage()
  const post=token=>backupAPI(new Request('https://crona.test/api/backup',{method:'POST',
    headers:{'X-Crona-Snapshot':token}}),db,r2)
  assert.equal((await post('no')).status,403)
  assert.equal((await post('request')).status,202)
  const grant=sqlite.prepare('SELECT nonce FROM crona_backup_challenge').get().nonce
  const {day,status,digest}=await (await post(grant)).json()
  assert.equal(status,'verified')
  assert.equal((await post(grant)).status,403)
  assert.equal((await snapshotStep(db,r2)).digest,digest)
  const dir=mkdtempSync(join(tmpdir(),'crona-restore-'))
  const target=join(dir,'copy.sqlite')
  const read=key=>r2.values.get(key)
  try {
    await restore(read,day,target,digest)
    const result=new DatabaseSync(target,{readOnly:true})
    for (const table of ['crona_accounts','crona_credentials','crona_businesses','crona_team','crona_imports','crona_parts']) {
      const sql='SELECT * FROM '+table
      assert.deepEqual(result.prepare(sql).all(),sqlite.prepare(sql).all())
    }
    assert.equal(result.prepare('SELECT count(*) n FROM crona_backup_challenge').get().n,0)
    result.close()
    await assert.rejects(restore(read,day,target,digest),{code:'EEXIST'})
    r2.values.set('crona-v1/'+day+'/parts-0.json','broken')
    await assert.rejects(restore(read,day,target+'.bad',digest),/Damaged/)
    assert.equal(existsSync(target+'.bad'),false)
  } finally { rmSync(dir,{recursive:true,force:true}) }
})

test('Bounded snapshots resume without mixing newer records, retain seven completed days',async()=>{
  const {db,call,register,create}=fixture()
  const owner=await register('owner')
  const root=await create(owner)
  const add=version=>call(owner,root+'/receipts',file,{...headers,'X-Crona-Version':String(version)})
  for (let i=0;i<21;i++) assert.equal((await add(i)).status,201)
  const r2=storage()
  const start=Date.UTC(2026,10,1)
  assert.equal((await snapshotStep(db,r2,start)).status,'continue')
  assert.equal(r2.values.has('crona-v1/index/2026-11-01.json'),false)
  await add(21)
  assert.equal((await snapshotStep(db,r2,start)).status,'verified')
  const first=JSON.parse(r2.values.get('crona-v1/index/2026-11-01.json'))
  assert.equal(first.parts,21)
  const sentinel='elsewhere/test'
  r2.values.set(sentinel,'untouched')
  for(let i=1;i<=8;i++) {
    const now=start+i*86400000
    while ((await snapshotStep(db,r2,now)).status==='continue') {}
  }
  assert.equal([...r2.values.keys()].filter(k=>k.startsWith('crona-v1/index/')).length,7)
  assert.equal(r2.values.has('crona-v1/2026-11-01/records.json'),false)
  assert.equal(r2.values.get(sentinel),'untouched')
})

function sessionRequest(db,path,body,cookie='',origin='https://crona.test',algorithm='pbkdf2') {
  return dispatch(new Request('https://crona.test/api/cloud/'+path,{
    method:body===undefined?'GET':'POST',
    headers:{'X-Crona-Request':'1',Origin:origin,Cookie:cookie,'Content-Type':'application/json'},
    body:JSON.stringify(body),
  }),db,'local-test',algorithm)
}

test('Registration, origin checks, password verification, logout and expired tokens',async()=>{
  const {db,sqlite}=fixture()
  const input={login:'Cafe.Park',password:crypto.randomUUID()}
  const ask=(...args)=>sessionRequest(db,...args)
  assert.equal((await ask('register',input,'','https://other.test')).status,403)
  assert.equal((await ask('register',{...input,password:'small'})).status,400)
  const created=await ask('register',input)
  assert.equal(created.status,201)
  const user=await created.json()
  assert.equal(user.login,'cafe.park')
  const header=created.headers.get('set-cookie')
  assert.match(header,/^__Host-crona-session=[a-f0-9]{64}; Path=\/; Max-Age=43200; Secure; HttpOnly; SameSite=Lax$/)
  const cookie=header.split(';')[0]
  assert.notEqual(sqlite.prepare('SELECT digest FROM crona_sessions').get().digest,cookie.split('=')[1])
  const credentials=sqlite.prepare('SELECT * FROM crona_credentials').get()
  assert.equal(credentials.iterations,600000)
  assert.match(credentials.verifier,/^[a-f0-9]{64}$/)
  assert.equal(JSON.stringify(credentials).includes(input.password),false)
  assert.equal((await ask('register',{...input,login:user.login})).status,409)
  assert.equal((await ask('login',{...input,password:crypto.randomUUID()})).status,401)
  assert.deepEqual(await (await ask('account',undefined,cookie)).json(),user)
  assert.equal((await ask('logout',{},cookie,'https://other.test')).status,403)
  assert.equal((await ask('logout',{},cookie)).status,200)
  assert.equal((await ask('account',undefined,cookie)).status,401)
  const login=await ask('login',input)
  assert.equal(login.status,200)
  const next=login.headers.get('set-cookie').split(';')[0]
  assert.notEqual(cookie,next)
  sqlite.exec('UPDATE crona_sessions SET expires=0')
  assert.equal((await ask('account',undefined,next)).status,401)
  sqlite.exec('UPDATE crona_limits SET attempts=90')
  assert.equal((await ask('login',input)).status,429)
  sqlite.exec('UPDATE crona_limits SET expires=0')
  assert.equal((await ask('login',input)).status,200)
  sqlite.close()
})

test('A restored cloud backup starts on the standalone server and requires fresh login',async()=>{
  const {db,sqlite}=fixture()
  const input={login:'manager',password:crypto.randomUUID()}
  const created=await sessionRequest(db,'register',input,'','https://crona.test','scrypt')
  assert.equal(created.status,201)
  assert.match(sqlite.prepare('SELECT verifier FROM crona_credentials').get().verifier,/^\$scrypt\$/)
  const cookie=created.headers.get('set-cookie').split(';')[0]
  const user=await created.json()
  const r2=storage()
  const {day,status,digest}=await snapshotStep(db,r2)
  assert.equal(status,'verified')
  const dir=mkdtempSync(join(tmpdir(),'crona-portable-'))
  try {
    const file=join(dir,'crona.sqlite')
    await restore(key=>r2.values.get(key),day,file,digest)
    const recovered=openDB(file)
    try {
      assert.equal((await sessionRequest(recovered.db,'account',undefined,cookie)).status,401)
      const login=await sessionRequest(recovered.db,'login',input)
      assert.equal(login.status,200)
      assert.deepEqual(await login.json(),user)
    } finally {recovered.sqlite.close()}
  } finally {sqlite.close();rmSync(dir,{recursive:true,force:true})}
})

test('A paired cafe upload has one journal position and requires both types in order',async()=>{
  const {call,register,create}=fixture()
  const owner=await register('manager')
  const root=await create(owner)
  const receipt={external_id:'p01',sold_at:'2026-12-07T12:15:00+03:00',amount_kopecks:5000}
  const shift={cashier_id:'a',starts_at:'2026-12-07T12:00:00+03:00',ends_at:'2026-12-07T13:00:00+03:00'}
  const metadata={...headers,'X-Crona-Received':'2','X-Crona-Inserted':'2'}
  for(const rows of [[shift,receipt],[receipt,receipt],[shift,shift],[receipt,null],[receipt,{}]]) {
    assert.equal((await call(owner,root+'/cafe',JSON.stringify(rows),metadata)).status,400)
  }
  const combined=JSON.stringify([receipt,shift])
  const result=await call(owner,root+'/cafe',combined,metadata)
  assert.equal(result.status,201)
  const {imports}=await (await call(owner,root)).json()
  assert.equal(imports.length,1)
  assert.equal(imports[0].kind,'cafe')
  assert.equal(await (await call(owner,root+'/'+imports[0].id)).text(),combined)
})
