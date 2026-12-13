import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {cloudAPI} from './app/accounts.mjs'
import {backupAPI,snapshotStep} from './app/backup.mjs'
import {restore} from './restore.mjs'
import {mkdtempSync, rmSync, existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

// A fresh, offline SQLite DB per test with the subset of D1 used by the Worker.
// The browser suite separately exercises the real D1 binding in local Wrangler.
function fixture() {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(readFileSync(new URL('./drizzle/0000_accounts.sql',import.meta.url),'utf8'))
  sqlite.exec(readFileSync(new URL('./drizzle/0001_team.sql',import.meta.url),'utf8'))
  const db = {
    prepare(sql) {
      const statement=sqlite.prepare(sql)
      return {all:()=>({results:statement.all()}),bind:(...args)=>({
        run:()=>({meta:statement.run(...args)}),
        first:()=>statement.get(...args),
        all:()=>({results:statement.all(...args)}),
      })}
    },
    batch(statements) {
      sqlite.exec('BEGIN')
      try {
        const results=statements.map(s=>s.run?s.run():s.all())
        sqlite.exec('COMMIT')
        return results
      } catch (e) {sqlite.exec('ROLLBACK');throw e}
    }
  }
  const origin='https://crona.test'
  const call=(user,path,body,headers={})=>cloudAPI(new Request(origin+'/api/cloud/'+path,{
    method:body===undefined?'GET':'POST',body,headers:{
      'X-Crona-Request':'1',Origin:origin,'Content-Type':'application/json',
      'X-Crona-Account':user?.id ?? '',...headers,
    },
  }), db, user ? {userId:user.subject,email:user.email ?? 'test@crona.test'}:null)
  async function register(subject) {
    const {account:id}=await (await call({subject},'account','')).json()
    return {subject,id}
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

test('Separate principals, including when display email matches',async()=>{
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
test('Invitations bind to verified email, then account, roles and revocations are enforced',async()=>{
  const {call,create,register}=fixture()
  const owner=await register('manager')
  const member={...await register('barista'),email:'Staff@example.org'}
  const stranger={...await register('third'),email:'other@example.org'}
  const root=await create(owner)
  const team=root.replace('/imports','/team')
  const action=(who,where,data)=>call(who,where,JSON.stringify(data))
  const invite={email:member.email.toLowerCase(),name:'Анна',role:'viewer'}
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
  await call(owner,root.replace('/imports','/team'),JSON.stringify({name:'Anna',email:'anna@example.org',role:'editor'}))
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
    for (const table of ['crona_accounts','crona_businesses','crona_team','crona_imports','crona_parts']) {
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
