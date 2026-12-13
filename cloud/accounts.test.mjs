import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {cloudAPI} from './app/accounts.mjs'

// A fresh, offline SQLite DB per test with the subset of D1 used by the Worker.
// The browser suite separately exercises the real D1 binding in local Wrangler.
function fixture() {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(readFileSync(new URL('./drizzle/0000_accounts.sql',import.meta.url),'utf8'))
  const db = {
    prepare(sql) {
      const statement=sqlite.prepare(sql)
      return {bind:(...args)=>({
        run:()=>({meta:statement.run(...args)}),
        first:()=>statement.get(...args),
        all:()=>({results:statement.all(...args)}),
      })}
    },
    batch(statements) {
      sqlite.exec('BEGIN')
      try {
        const results=statements.map(s=>s.run())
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
  }), db, user ? {userId:user.subject,email:'test@crona.test'}:null)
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
  return {call,register,create,sqlite}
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
