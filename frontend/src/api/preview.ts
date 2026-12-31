import type {Business} from './businesses'
// Static examples are computed by this exact Go build. On the first change,
// switch to the live in-memory database for the rest of the tab's lifetime.
type Reply = {id:number; status:number; text:string; failed?:boolean}
type Pending = {resolve:(value:Response)=>void; reject:(reason:Error)=>void; timer:number}
const pending = new Map<number,Pending>()
let worker: Worker | undefined
let initial: Promise<Record<string,unknown>> | undefined
let serial=0
let changed=false
let stopped=false

export class ReportEngineError extends Error {
  constructor() {
    super('Не удалось запустить расчёты. Откройте Crona в современном браузере с поддержкой WebAssembly и обновите страницу.')
  }
}

export function resetEngine() {
  stopWorker()
  changed = stopped = false
}

function stopWorker() {
  worker?.terminate()
  worker=undefined
  stopped=changed
  for(const item of pending.values()){
    clearTimeout(item.timer)
    item.reject(new ReportEngineError())
  }
  pending.clear()
}

function getWorker() {
  if(stopped) throw new ReportEngineError()
  if(worker) return worker
  const engine = new Worker('/live/worker.js',{type:'module'})
  worker=engine
  engine.onerror = ()=>{if(worker===engine) stopWorker()}
  engine.onmessage = ({data}:MessageEvent<Reply>)=>{
    if(worker!==engine) return
    if(data.failed){stopWorker();return}
    const item=pending.get(data.id)
    if(!item) return
    clearTimeout(item.timer)
    pending.delete(data.id)
    item.resolve(new Response(data.text,{status:data.status}))
  }
  return worker
}

export async function previewRequest(path:string, options:RequestInit, company?:Business):Promise<Response> {
  const method=options.method??'GET'
  options.signal?.throwIfAborted()
  if (!company && method==='GET' && !changed) {
    initial ??= fetch('/demo.json').then(res=>{
      if(!res.ok) throw new Error('Не удалось загрузить пример кафе.')
      return res.json()
    })
    const snapshot=await initial
    options.signal?.throwIfAborted()
    if (!changed && Object.hasOwn(snapshot,path)) return Response.json(snapshot[path])
  }
  const body=new Uint8Array(await new Response(options.body).arrayBuffer())
  const type=new Headers(options.headers).get('Content-Type')??'application/json'
  const id=++serial
  options.signal?.throwIfAborted()
  const engine=getWorker()
  if(method!=='GET' && !path.split('?',1)[0].endsWith('/preview')) changed=true
  return new Promise<Response>((resolve,reject)=>{
    const timer=window.setTimeout(stopWorker,90000)
    pending.set(id,{resolve,reject,timer})
    engine.postMessage({id,path,method,type,body,company},[body.buffer])
  })
}
