import {createServer} from 'node:http'
import {createReadStream, readFileSync, statSync, readdirSync, mkdirSync, existsSync, renameSync, unlinkSync} from 'node:fs'
import {resolve, join, extname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {backup, DatabaseSync} from 'node:sqlite'
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {openDB} from './sqlite.mjs'
import {dispatch} from '../app/auth.mjs'
import {createReview} from './review.mjs'

process.umask(0o077)
const root=fileURLToPath(new URL('../../',import.meta.url))
const host=process.env.HOST || '127.0.0.1'
const port=Number(process.env.PORT || 8080)
const base=process.env.PUBLIC_ORIGIN
const localAccounts=process.env.CRONA_LOCAL_ACCOUNTS==='1'
if (base && (new URL(base).origin!==base || !base.startsWith('https://'))) {
  throw Error('Use an HTTPS origin without a trailing slash.')
}
const data=resolve(process.env.DATA_DIR || join(root,'data'))
const copies=resolve(process.env.BACKUP_DIR || join(root,'backups'))
mkdirSync(data,{recursive:true})
mkdirSync(copies,{recursive:true})
const {sqlite,db}=openDB(join(data,'crona.sqlite'))

// Only known build files are addressable. User-controlled paths never reach fs.
const assets=new Map()
function loadFiles(directory,prefix='/') {
  for (const entry of readdirSync(directory,{withFileTypes:true})) {
    const name=prefix+entry.name
    const path=join(directory,entry.name)
    if (entry.isDirectory()) loadFiles(path,name+'/')
    else if (entry.isFile() && !entry.name.startsWith('.')) assets.set(name,{path,size:statSync(path).size})
  }
}
loadFiles(join(root,'frontend/dist'))
if (!assets.has('/index.html') || !assets.has('/demo.json')) throw Error('Run npm run build:cloud before starting.')
assets.set('/',assets.get('/index.html'))
let review
if (localAccounts && !base && process.env.CRONA_REVIEW_FILE) {
  review = createReview(JSON.parse(readFileSync(process.env.CRONA_REVIEW_FILE,'utf8')),
    JSON.parse(readFileSync(assets.get('/demo.json').path,'utf8')))
  assets.set('/review',assets.get('/index.html'))
}
const mime={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript',
  '.csv':'text/csv; charset=utf-8','.json':'application/json','.png':'image/png','.txt':'text/plain; charset=utf-8'}

let saving=false
async function copyDatabase(force=false) {
  const localTime=new Date(Date.now()+3*3600000)
  const day=localTime.toISOString().slice(0,10)
  const destination=join(copies,'crona-'+day+'.sqlite')
  if (saving || existsSync(destination) || (!force && localTime.getUTCHours()<3)) return
  const tmp=join(copies,'.snapshot-'+crypto.randomUUID()+'.sqlite')
  saving=true
  try {
    await backup(sqlite,tmp)
    const check = new DatabaseSync(tmp)
    try {
      check.exec('PRAGMA journal_mode=DELETE; DELETE FROM crona_sessions; DELETE FROM crona_backup_challenge; DELETE FROM crona_limits; VACUUM;')
      if (check.prepare('PRAGMA integrity_check').get().integrity_check!=='ok' || check.prepare('PRAGMA foreign_key_check').get())
        throw Error('Failed backup integrity check')
    } finally {check.close()}
    renameSync(tmp,destination)
    const older=readdirSync(copies).filter(name=>/^crona-\d{4}-\d\d-\d\d\.sqlite$/.test(name)).sort().reverse().slice(7)
    for (const item of older) unlinkSync(join(copies,item))
    console.log('Verified database backup',day)
  } finally {saving=false; if (existsSync(tmp)) unlinkSync(tmp)}
}

if (process.argv.includes('--backup')) {
  await copyDatabase(true)
  sqlite.close()
  process.exit(0)
}

const server=createServer({requestTimeout:30000,headersTimeout:10000},async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('X-Frame-Options','DENY')
  res.setHeader('Referrer-Policy','same-origin')
  res.setHeader('Cache-Control','no-store')
  try {
    const authority=req.headers.host
    if (!authority || !/^[a-z0-9.-]+(:\d{1,5})?$/i.test(authority)) {res.writeHead(400).end();return}
    const loopback=/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(authority)
    const origin=base || (loopback?'http://':'https://')+authority
    if (!req.url.startsWith('/') || req.url.startsWith('//')) {res.writeHead(400).end();return}
    const url=new URL(req.url,origin)
    if (url.origin!==origin) {res.writeHead(400).end();return}
    if (url.pathname==='/api/health') {
      sqlite.prepare('SELECT 1 FROM crona_credentials LIMIT 1').get()
      res.writeHead(200,{'Content-Type':'application/json'}).end('{"ok":true}')
      return
    }
    if (review && url.pathname.startsWith('/api/review/')) {
      if (!['GET','POST'].includes(req.method)) {res.writeHead(405).end();return}
      if (Number(req.headers['content-length'])>1024) {res.writeHead(413).end();return}
      const request=new Request('http://'+authority+url.pathname+url.search,{method:req.method,headers:req.headers,
        ...(req.method==='POST'?{body:Readable.toWeb(req),duplex:'half'}:{})})
      const reply=await review(request)
      res.writeHead(reply.status,{'Content-Type':'application/json'}).end(Buffer.from(await reply.arrayBuffer()))
      return
    }
    if (url.pathname.startsWith('/api/cloud/')) {
      // On an HTTP-only deployment the login API is reserved for an SSH tunnel.
      // Host alone is client supplied. Require an actual local connection too.
      if (localAccounts && (!loopback || !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))) {
        res.writeHead(403,{'Content-Type':'application/json'})
        res.end('{"error":"Для входа требуется защищённое подключение."}')
        return
      }
      if (!['GET','POST'].includes(req.method)) {res.writeHead(405).end();return}
      if (Number(req.headers['content-length'])>8388608) {res.writeHead(413).end();return}
      const request=new Request(url,{method:req.method,headers:req.headers,
        ...(req.method==='POST'?{body:Readable.toWeb(req),duplex:'half'}:{})})
      const reply=await dispatch(request,db,req.socket.remoteAddress)
      res.writeHead(reply.status,Object.fromEntries(reply.headers))
      res.end(Buffer.from(await reply.arrayBuffer()))
      return
    }
    const file=assets.get(url.pathname)
    if (!file || !['HEAD','GET'].includes(req.method)) {res.writeHead(404).end();return}
    res.writeHead(200,{'Content-Type':mime[extname(file.path)] || 'application/octet-stream',
      'Content-Length':file.size,'Cache-Control':url.pathname.startsWith('/assets/')?'public, max-age=31536000, immutable':'no-cache'})
    if (req.method==='HEAD') {res.end();return}
    // Stream the multi-megabyte report engine with backpressure, even on a slow client.
    await pipeline(createReadStream(file.path),res)
  } catch {
    if (res.destroyed) return
    if (res.headersSent) {res.destroy();return}
    res.writeHead(500,{'Content-Type':'application/json'})
    res.end('{"error":"Не удалось выполнить запрос."}')
  }
})
server.listen(port,host,()=>console.log('Crona listening',host,port))
const timer=setInterval(()=>copyDatabase().catch(()=>console.error('Database backup failed, will retry')),60000)
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{
  clearInterval(timer)
  server.close(()=>{if(!saving) sqlite.close()})
})
