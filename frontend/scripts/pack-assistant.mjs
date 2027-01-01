// Optional, offline, Node 24+. Run with a local directory containing the two
// upstream files listed in docs/assistant.md. Never load model code or pickle.
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {loadEncoder,positions,wordPieces,words} from '../src/assistant/encoder.ts'
import corpus from './questions.json' with {type:'json'}

function source(name,digest) {
  const bytes=readFileSync(join(process.argv[2],name))
  if(createHash('sha256').update(bytes).digest('hex')!==digest) throw Error('Unexpected upstream file: '+name)
  return bytes
}
const original=source('vocab.txt','f056a69b097422652053bf87565c35543e5d81540ca4b7dddd28de4157a969e0').toString().trimEnd().split('\n')
const weights=source('model.safetensors','26ebb6db2a68593c54c74902d7a74f332da66297693f965cc9f1b0af4abf3894')
const start=Number(weights.readBigUInt64LE(0))+8
const info=JSON.parse(weights.subarray(8,start))
const vocab=new Map(original.map((s,i)=>[s,i]))
const examples=Object.entries(corpus).flatMap(([intent,questions])=>questions.map(q=>[intent,q]))
const keep=new Set([0,1,2,3,4])
for(const [,q] of examples) for(const word of words(q)) for(const id of wordPieces(word,vocab)) keep.add(id)
// Keep short Cyrillic WordPieces for words outside the example set.
original.forEach((s,i)=>{
  if(/^(##)?([а-яё]{1,3}|[0-9]{1,2}|[a-z]|\?)$/.test(s) || i<8500 && /^(##)?[а-яё]+$/.test(s)) keep.add(i)
})
const indices=Array.from(keep).sort((a,b)=>a-b)
const tokens=indices.map(i=>original[i])
function read(key) {
  const tensor=info['bert.'+key]
  if(tensor.dtype!=='F32') throw Error(key)
  const [a,b]=tensor.data_offsets
  return new Float32Array(weights.buffer,weights.byteOffset+start+a,(b-a)/4)
}

const parts=[]
function pack(key,rows) {
  const cols=info['bert.'+key].shape[1]
  const src=read(key)
  const n=rows?.length ?? src.length/cols
  const scales=new Float32Array(n)
  const bytes=new Int8Array(n*cols)
  for(let r=0;r<n;r++){
    const row=(rows?.[r]??r)*cols
    let max=0
    for(let j=0;j<cols;j++) max=Math.max(max,Math.abs(src[row+j]))
    scales[r]=max/127 || 1
    for(let j=0;j<cols;j++) bytes[r*cols+j]=Math.round(src[row+j]/scales[r])
  }
  parts.push(Buffer.from(scales.buffer),Buffer.from(bytes.buffer))
}
function full(key,size) {
  const data=read(key)
  parts.push(Buffer.from(data.buffer,data.byteOffset,size?size*4:data.byteLength))
}
function pair(key) {
  if(key.endsWith('LayerNorm')) full(key+'.weight')
  else pack(key+'.weight')
  full(key+'.bias')
}
pack('embeddings.word_embeddings.weight',indices)
pack('embeddings.position_embeddings.weight',Array.from({length:positions},(_,i)=>i))
full('embeddings.token_type_embeddings.weight',312)
pair('embeddings.LayerNorm')
for(let i=0;i<3;i++){
  for(const name of ['attention.self.query','attention.self.key','attention.self.value','attention.output.dense',
    'attention.output.LayerNorm','intermediate.dense','output.dense','output.LayerNorm']) pair('encoder.layer.'+i+'.'+name)
}
function header(examples){
  const json=JSON.stringify({version:1,tokens,examples})
  const n=Buffer.byteLength(json)
  const aligned=Math.ceil(n/4)*4
  const bytes=Buffer.alloc(4+aligned,32)
  bytes.writeUInt32LE(aligned)
  bytes.write(json,4)
  return bytes
}
const {embed}=loadEncoder(Uint8Array.from(Buffer.concat([header([]),...parts])).buffer)
const vectors=examples.map(([,text])=>{
  const v=embed(text)
  if(!v || !v.every(Number.isFinite)) throw Error(text)
  return Buffer.from(v.buffer)
})
const binary=Buffer.concat([header(examples),...parts,...vectors])
writeFileSync(new URL('../src/assistant/rubert-cafe.bin',import.meta.url),binary)
console.log(tokens.length,'tokens,',examples.length,'examples,',binary.length,'bytes')
