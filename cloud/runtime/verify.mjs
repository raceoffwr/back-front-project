// Read-only smoke test for the standalone deployment. Never send credentials.
import assert from 'node:assert/strict'

const base=new URL(process.argv[2] || 'http://127.0.0.1:8080')
if ((base.protocol!=='https:' && !(base.protocol==='http:' && ['localhost','127.0.0.1'].includes(base.hostname)))
    || base.pathname!=='/' || base.username || base.password || base.search || base.hash) {
  throw Error('Укажите HTTPS-адрес сайта без параметров или локальный адрес сервера.')
}

async function check(path,status=200,options={}) {
  const response=await fetch(new URL(path,base),{
    ...options,redirect:'manual',signal:AbortSignal.timeout(15000),
  })
  assert.equal(response.status,status,`${path} — HTTP ${response.status}, ожидался ${status}`)
  return response
}

const health=await check('/api/health')
assert.equal((await health.json()).ok,true,'База данных недоступна')
console.log('База данных отвечает.')

const html=await (await check('/')).text()
const script=html.match(/src="(\/assets\/index-[\w-]+\.js)"/)?.[1]
assert.ok(script,'Не удалось найти скрипт интерфейса')
const bundle=await check(script,200,{method:'HEAD'})
assert.match(bundle.headers.get('content-type')||'',/javascript/)
for (const path of ['/live/crona.bin','/live/pglite.bin','/live/postgres.bin']) {
  const file=await check(path,200,{method:'HEAD'})
  assert.ok(Number(file.headers.get('content-length'))>0,`Нет файла ${path}`)
  assert.match(file.headers.get('content-type')||'',/octet-stream/)
}
console.log('Интерфейс и файлы расчёта отчётов доступны.')

const demo=await (await check('/demo.json')).json()
const sales=Object.entries(demo).filter(([key])=>key.includes('/analytics/daily?date='))
assert.ok(sales.length>0,'В сборке нет демонстрационных продаж')
for (const [,day] of sales) {
  assert.equal(Date.parse(day.date)-Date.parse(day.previous_week?.date),7*86400000)
  for(const period of [day,day.previous_week]) {
    assert.equal(period.hourly.length,24)
    assert.equal(period.hourly.reduce((n,h)=>n+h.receipt_count,0),period.receipt_count)
    assert.equal(period.hourly.reduce((n,h)=>n+h.revenue_kopecks,0),period.revenue_kopecks)
    assert.equal(Math.round(period.revenue_kopecks/period.receipt_count),period.average_receipt_kopecks)
  }
}
console.log('Демонстрационные продажи за оба дня совпадают с почасовыми итогами.')

for (const path of ['/RUBERT-LICENSE.txt','/observations.html','/cafe-receipts.csv','/cafe-shifts.csv','/cafe-visitors.csv','/cafe-service.csv']) {
  const file=await check(path,200,{method:'HEAD'})
  assert.ok(Number(file.headers.get('content-length'))>0, path)
}
for (const [path,day] of sales) {
  const plan=demo[path.replace('/daily?', '/staffing-recommendations?')]
  const pilot=demo[path.replace('/daily?', '/pilot?')]
  assert.equal(pilot.days.length,14)
  assert.equal(pilot.days.at(-1).date,day.date)
  assert.equal(plan.has_schedule,true)
  const lunch=plan.hourly[12].estimate
  assert.ok(lunch && lunch.observations===8 && lunch.validation_days===6 &&
    Number.isFinite(lunch.mean_absolute_error),'Нет оценки спроса за обеденный час')
  for(const sale of day.hourly) {
    assert.equal(plan.hourly[sale.hour].recorded_receipts,sale.receipt_count)
    assert.equal(pilot.days.at(-1).hourly[sale.hour].receipts,sale.receipt_count)
  }
}
console.log('План смены и сравнение двух недель согласованы с продажами.')

const guest=await check('/api/cloud/businesses',401,{headers:{'X-Crona-Request':'1'}})
assert.match(guest.headers.get('cache-control')||'',/no-store/)
assert.ok((await guest.json()).error,'Отсутствует сообщение о необходимости авторизации')
console.log('Личные компании закрыты для гостей. Проверка завершена.')
