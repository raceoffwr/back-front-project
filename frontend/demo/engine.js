// The same entry point runs in the snapshot generator and each tab's worker.
import './wasm_exec.js'
import { PGlite } from './pg/index.js'
import { cafeId, generate } from './fixtures.mjs'

export async function connect(load, company) {
  const [goModule, pgliteWasmModule, initdbWasmModule, fs, schema] = await Promise.all([
    load('crona').then(WebAssembly.compile),
    load('pglite').then(WebAssembly.compile),
    load('initdb').then(WebAssembly.compile),
    load('postgres'),
    load('schema'),
  ])
  const db = await PGlite.create({pgliteWasmModule, initdbWasmModule, fsBundle:new Blob([fs])})
  await db.exec(new TextDecoder().decode(schema))
  await db.query("INSERT INTO businesses(id,name,created_at,updated_at) VALUES ($1,$2,$3,$3)",
    company ? [company.id,company.name,company.created_at] : [cafeId,'Кафе у парка','2026-10-01T04:00:00Z'])
  globalThis.cronaPostgres = bytes => db.execProtocolRawSync(bytes)
  const go = new globalThis.Go()
  const ready = new Promise(resolve=>{ globalThis.cronaReady=resolve })
  const instance = await WebAssembly.instantiate(goModule,go.importObject)
  const stopped = go.run(instance).then(()=>{throw Error('Go runtime stopped')})
  const send = await Promise.race([ready,stopped])
  function request(path, method='GET', type='application/json', body=new Uint8Array()) {
    return Promise.race([stopped,new Promise(resolve => {
      send(method,path,type,body,(status,text)=>resolve({status,text}))
    })])
  }
  if (company) return request
  for (const [source,rows] of Object.entries(generate())) {
    const body = new TextEncoder().encode(JSON.stringify(rows))
    const result = await request(`/api/businesses/${cafeId}/imports/${source}`,'POST','application/json',body)
    if(result.status!==200) throw Error(source+' '+result.text)
  }
  return request
}
