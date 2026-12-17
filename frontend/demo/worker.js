import { connect } from './engine.js'

async function load(name) {
  const response = await fetch(new URL('./'+name+'.bin',import.meta.url))
  if (!response.ok || !response.body) throw Error('Asset not available')
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}

let queue
function failed() {
  self.postMessage({failed:true})
  self.close()
}
self.onmessage = event => {
  const {id,path,method,type,body} = event.data
  queue ??= connect(load, event.data.company)
  queue = queue.then(async request=>{
    const response=await request(path,method,type,body)
    self.postMessage({id,...response})
    return request
  })
  // Notify the page directly if initialization or a queued calculation fails.
  queue.catch(failed)
}
self.onunhandledrejection = failed
