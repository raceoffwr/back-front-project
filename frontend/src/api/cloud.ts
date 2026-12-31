import type {Business} from './businesses'
import {previewRequest, resetEngine, ReportEngineError} from './preview'
import {parseResponse} from './response'
import {review} from './transport'

export type Identity = {account: string; login: string}
type Entry = {id:string; kind:string; position:number; format:string; inserted:number; received:number}
type Journal = {business:Business; imports:Entry[]}
let account = ''
let active = ''
let applied = 0
let queue = Promise.resolve()

function discard() {
  active = ''
  applied = 0
  resetEngine()
}

export function forgetAccount() {
  account = ''
  discard()
}

export function selectAccount(id: string) {
  if (account !== id) forgetAccount()
  account = id
}

// The campus host is shared across team ports. Keep the demo ticket scoped
// to this tab and origin, outside cookies and the private account API.
const reviewKey = 'crona:review-session'
async function remote(path: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers)
  headers.set('X-Crona-Request','1')
  if (account) headers.set('X-Crona-Account', account)
  if (review) {
    const token = sessionStorage.getItem(reviewKey)
    if (token) headers.set('X-Crona-Review',token)
  }
  const response = await fetch((review?'/api/review/':'/api/cloud/') + path, {
    ...options, headers, cache:'no-store', credentials:review?'omit':'same-origin', redirect:'error',
  })
  if (review && response.status===410) {
    sessionStorage.removeItem(reviewKey)
    window.dispatchEvent(new Event('crona-expired'))
    throw new Error('Срок тестового доступа истёк.')
  }
  if (response.status === 401 && !['account','login','register'].includes(path)) {
    window.dispatchEvent(new Event('crona-expired'))
  }
  return response
}

export async function authenticate(login:string,password:string,register:boolean):Promise<Identity> {
  const response = await remote(register?'register':'login',{
    method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify({login,password}),
  })
  if (!response.ok) {
    const data=await response.json().catch(()=>({}))
    throw new Error(data.error||'Ошибка входа. Повторите попытку.')
  }
  const identity = await response.json()
  if (review) sessionStorage.setItem(reviewKey,identity.session)
  return {login:identity.login,account:identity.account}
}

export async function signOut() {
  await parseResponse(await remote('logout',{method:'POST'}))
  if (review) sessionStorage.removeItem(reviewKey)
}

export async function identity(): Promise<Identity | null> {
  const response = await remote('account')
  if (response.status===401) return null
  return await parseResponse(response) as Identity
}

export async function teamRequest<T>(path:string, data?:object, signal?:AbortSignal):Promise<T> {
  const res=await remote(path,data
    ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal}
    : {signal})
  if ([403,404,409].includes(res.status)) window.dispatchEvent(new Event('crona-access-change'))
  return await parseResponse(res) as T
}

async function report(path:string, options:RequestInit, owner:string):Promise<Response> {
  const checkSession = () => {
    if (!account || owner!==account) throw new Error('Войдите в кабинет заново.')
  }
  checkSession()
  options.signal?.throwIfAborted()
  const match = /^\/api\/businesses\/([a-f0-9-]{36})\/(analytics|imports)\/?.*$/.exec(path)
  if (!match) throw new Error('Неверная ссылка на отчёт.')
  const [,id,section] = match
  const root = 'businesses/'+id+'/imports'
  const meta = await remote(root,{signal:options.signal})
  if (!meta.ok) {
    if (meta.status===403 || meta.status===404) {
      discard()
      window.dispatchEvent(new Event('crona-access-change'))
    }
    return meta
  }
  const {business,imports} = await meta.json() as Journal
  checkSession()
  const write = options.method === 'POST'
  if (section==='imports' && !write) return Response.json(imports.slice().reverse())
  if (write && business.role!=='owner' && business.role!=='editor') {
    window.dispatchEvent(new Event('crona-access-change'))
    return Response.json({error:'Проверять и загружать файлы могут владелец и редактор.'},{status:403})
  }
  if (active !== id || applied > imports.length) {
    discard()
    active = id
  }
  // Each company has its own in-memory database. Only replay missing committed
  // batches. On a failed save, drop the tentative state before any new read.
  try {
    for (const entry of imports.slice(applied)) {
      if (entry.position!==applied+1) throw new Error('Нарушена последовательность загрузок.')
      const stored = await remote(root+'/'+entry.id)
      if (!stored.ok) await parseResponse(stored)
      const body = await stored.arrayBuffer()
      checkSession()
      const response = await previewRequest('/api/'+root+'/'+entry.kind,{
        method:'POST',headers:{'Content-Type':entry.format},body,
      },business)
      if (!response.ok) throw new Error('Ошибка чтения загрузки №'+entry.position+'. Откройте историю импорта.')
      applied++
    }
    options.signal?.throwIfAborted()
    const result = await previewRequest(path,options,business)
    // The preview transaction has already rolled back in the local Go engine.
    // Never append the file to the remote journal or advance its version.
    if (!write || !result.ok || path.split('?',1)[0].endsWith('/preview')) return result
    const {inserted,duplicates} = await result.clone().json()
    if (!inserted) return result
    checkSession()
    const headers = new Headers(options.headers)
    headers.set('X-Crona-Received',String(inserted+duplicates))
    headers.set('X-Crona-Inserted',String(inserted))
    headers.set('X-Crona-Version',String(applied))
    const saved = await remote(path.slice('/api/'.length),{...options,headers})
    if ([403,404].includes(saved.status)) window.dispatchEvent(new Event('crona-access-change'))
    const confirmation = await parseResponse(saved) as {version:number}
    checkSession()
    if (confirmation.version !== applied+1) throw new Error('Проверьте сохранение файла в истории.')
    applied++
    return result
  } catch (error) {
    discard()
    throw error
  }
}

export function cloudRequest(path:string, options:RequestInit):Promise<Response> {
  if (review || path === '/api/businesses') return remote(path.slice('/api/'.length),options)
  const owner = account
  const job = queue.then(async()=>{
    try {
      return await report(path,options,owner)
    } catch (error) {
      // report() has discarded the broken engine. Rebuild once from the saved
      // journal on a read, never repeat a submission or a cancelled request.
      if (!(error instanceof ReportEngineError) || (options.method??'GET')!=='GET' ||
          options.signal?.aborted || account!==owner || !owner) throw error
      return report(path,options,owner)
    }
  })
  queue = job.then(()=>{},()=>{})
  return job
}
