import {classifier} from './match'
import modelURL from './rubert-cafe.bin?url'

let ready:Promise<ReturnType<typeof classifier>> | undefined
async function start(){
  const response=await fetch(modelURL,{credentials:'omit',referrerPolicy:'no-referrer'})
  if(!response.ok) throw Error('Model unavailable')
  return classifier(await response.arrayBuffer())
}

// This worker never receives business data. The question stays in memory only.
self.onmessage=async({data}:{data:string})=>{
  try {
    ready??=start()
    const predict=await ready
    self.postMessage({intent:predict(data)})
  } catch {
    ready=undefined
    self.postMessage({error:true})
  }
}
