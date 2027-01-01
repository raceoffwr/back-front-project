import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { gzipSync } from 'node:zlib'
import { cafeId,days } from './fixtures.mjs'

const output = 'dist/live'
const pg = 'node_modules/@electric-sql/pglite'
const src = pg+'/dist'
const goRoot = execFileSync('go',['env','GOROOT'],{encoding:'utf8'}).trim()
fs.mkdirSync(output+'/pg',{recursive:true})
fs.copyFileSync('demo/example-receipt.json','dist/example-receipt.json')
execFileSync('go',['build','-trimpath','-tags','timetzdata','-ldflags=-s -w','-o','../frontend/dist/live/crona.wasm','./cmd/api'],
  {cwd:'../backend',env:{...process.env,GOOS:'js',GOARCH:'wasm'}})
for(const name of ['engine.js','worker.js','fixtures.mjs']) fs.copyFileSync('demo/'+name,output+'/'+name)
fs.copyFileSync(goRoot+'/lib/wasm/wasm_exec.js', output+'/wasm_exec.js')
for(const name of fs.readdirSync(src).filter(f=>/^[\w.-]+\.js$/.test(f))) fs.copyFileSync(src+'/'+name,output+'/pg/'+name)
const schemaDir='../backend/migrations/'
const schema=fs.readdirSync(schemaDir).filter(x=>x.endsWith('.up.sql')).sort().map(f=>fs.readFileSync(schemaDir+f,'utf8')).join('\n')
const inputs={
  schema: Buffer.from(schema),
  crona:fs.readFileSync(output+'/crona.wasm'),
  pglite:fs.readFileSync(src+'/pglite.wasm'),
  initdb:fs.readFileSync(src+'/initdb.wasm'),
  postgres:fs.readFileSync(src+'/pglite.data'),
}
fs.unlinkSync(output+'/crona.wasm')
for(const [name,data] of Object.entries(inputs)){
  fs.writeFileSync(output+'/'+name+'.bin',gzipSync(data,{level:9}))
}
fs.writeFileSync(output+'/LICENSES.txt',['public/RUBERT-LICENSE.txt',pg+'/LICENSE','node_modules/csv-parse/LICENSE',goRoot+'/LICENSE',...['react','react-dom','scheduler','zod'].map(n=>'node_modules/'+n+'/LICENSE')].map(f=>fs.readFileSync(f,'utf8')).join('\n\n'))
const {connect} = await import('../dist/live/engine.js')
const request = await connect(async name=>inputs[name])
const root='/api/businesses/'+cafeId
const paths=['/api/session','/api/businesses',root+'/imports']
for(const day of days){
  for(const route of ['daily','menu','pilot','cashier-workload','staffing-recommendations','operations','purchasing','metrics']){
    paths.push(root+'/analytics/'+route+'?date='+day)
  }
}
const snapshot={}
for(const path of paths){
  const res = await request(path)
  if(res.status!==200)throw Error(path+' '+res.text)
  snapshot[path]=JSON.parse(res.text)
}
const mainDate='?date='+days[1]
const daily=snapshot[root+'/analytics/daily'+mainDate]
const plan=snapshot[root+'/analytics/purchasing'+mainDate]
if (!daily.receipt_count || plan.status!=='ready' || !plan.total_cost_kopecks) throw Error('No demo data')
fs.writeFileSync('dist/demo.json',JSON.stringify(snapshot))
console.log('Public example:',daily.receipt_count,'receipts,',plan.total_cost_kopecks,'kopecks')
process.exit(0)
