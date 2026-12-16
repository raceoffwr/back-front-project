import test from 'node:test'
import assert from 'node:assert/strict'
import {createReview,issueReview} from './runtime/review.mjs'

const origin='http://campus.test:8009'
const report='businesses/cafe/analytics/daily?date=2026-12-07'
function fixture() {
  const {config,password}=issueReview('tester',Date.now()+86400000)
  const review=createReview(config,{
    '/api/businesses':[{id:'cafe',name:'Кафе у парка'}],
    ['/api/'+report]:{receipt_count:166},
    '/api/businesses/cafe/imports':[{kind:'receipts'}],
  })
  const call=(path,body,user={},headers={})=>review(new Request(origin+'/api/review/'+path,{
    method:body===undefined?'GET':'POST',body:JSON.stringify(body),
    headers:{Origin:origin,'Content-Type':'application/json','X-Crona-Request':'1',
      'X-Crona-Review':user.session || '','X-Crona-Account':user.account || '',...headers},
  }))
  return {call,credentials:{login:config.login,password},config}
}

test('Review uses only a generated ticket and scoped sessions, never private cookies',async()=>{
  const {call,credentials,config}=fixture()
  assert.ok(!JSON.stringify(config).includes(credentials.password))
  assert.equal((await call('login',credentials,{}, {Origin:'http://campus.test:8001'})).status,403)
  assert.equal((await call('login',{...credentials,password:'wrong'})).status,401)
  assert.equal((await call('login',{...credentials,login:'other'})).status,401)
  assert.equal((await call('account')).status,401)
  const response=await call('login',credentials)
  assert.equal(response.status,200)
  assert.equal(response.headers.has('Set-Cookie'),false)
  const user=await response.json()
  assert.equal((await (await call('account',undefined,user)).json()).login,credentials.login)
  assert.equal((await call('account',undefined,{}, {Cookie:'__Host-crona-session='+user.session})).status,401)
  assert.equal((await call(report,undefined,{...user,account:'stale'})).status,401)
  assert.equal((await (await call('businesses',undefined,user)).json())[0].role,'viewer')
  assert.equal((await (await call(report,undefined,user)).json()).receipt_count,166)
  for (const path of ['register','businesses','businesses/cafe/imports/receipts','businesses/cafe/team'])
    assert.equal((await call(path,{},user)).status,403)
  for (const path of ['invitations','businesses/cafe/team','businesses/cafe/imports','businesses/other/analytics/daily'])
    assert.equal((await call(path,undefined,user)).status,404)
  const other=await (await call('login',credentials)).json()
  assert.equal((await call('logout',{},user)).status,200)
  assert.equal((await call(report,undefined,user)).status,401)
  assert.equal((await call(report,undefined,other)).status,200)
})

test('Review access ends after two hours or the configured cutoff',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  const {call,credentials}=fixture()
  const user=await (await call('login',credentials)).json()
  t.mock.timers.tick(2*3600000)
  assert.equal((await call('account',undefined,user)).status,401)
  t.mock.timers.tick(22*3600000-1)
  const last=await (await call('login',credentials)).json()
  assert.equal((await call('account',undefined,last)).status,200)
  t.mock.timers.tick(1)
  assert.equal((await call(report,undefined,last)).status,410)
  assert.equal((await call('login',credentials)).status,410)
})
