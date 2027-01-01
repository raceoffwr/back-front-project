// Inference for the three encoder blocks of cointegrated/rubert-tiny2.
// Single utterance, no padding, first 48 positions, normalized CLS pooling.
// Weights are unpacked only inside the question worker.
const width = 312
const heads = 12
const depth = width / heads
export const positions = 48
type Tensor = Float32Array
type Layer = (input: Tensor) => Tensor

export function words(text: string) {
  return text.toLowerCase().replaceAll('ё', 'е').match(/[а-яa-z]+|\d+|[?]/gu) ?? []
}

export function wordPieces(word: string, vocab: Map<string, number>) {
  const tokens: number[] = []
  for (let start=0; start<word.length;) {
    let end=word.length
    while (end>start) {
      const part=(start ? '##' : '')+word.slice(start,end)
      const token=vocab.get(part)
      if (token!==undefined) {
        tokens.push(token)
        break
      }
      end--
    }
    if (end===start) return [vocab.get('[UNK]')!]
    start=end
  }
  return tokens
}

export function dot(a: Tensor,b: Tensor) {
  let total=0
  for(let i=0;i<a.length;i++) total+=a[i]*b[i]
  return total
}

function layerNorm(gamma: Tensor, beta: Tensor) {
  return (v: Tensor,skip?: Tensor) => {
    let mean=0,variance=0
    for(let i=0;i<width;i++) {
      if(skip) v[i]+=skip[i]
      mean+=v[i]
    }
    mean/=width
    for(let i=0;i<width;i++) variance+=(v[i]-mean)**2
    const scale=1/Math.sqrt(variance/width+1e-12)
    for(let i=0;i<width;i++) v[i]=(v[i]-mean)*scale*gamma[i]+beta[i]
    return v
  }
}

function linear(weight: Tensor,bias: Tensor): Layer {
  return input=>{
    const out=new Float32Array(bias.length)
    let k=0
    for(let i=0;i<out.length;i++){
      let total=bias[i]
      for(let j=0;j<input.length;j++) total+=weight[k++]*input[j]
      out[i]=total
    }
    return out
  }
}

// Scaled dot-product attention, independent softmax per head.
function attention(q: Tensor, keys: Tensor[], values: Tensor[]) {
  const out=new Float32Array(width)
  const scores=new Float64Array(keys.length)
  for(let start=0;start<width;start+=depth){
    let max=-Infinity
    for(let j=0;j<keys.length;j++){
      let score=0
      for(let k=start;k<start+depth;k++) score+=q[k]*keys[j][k]
      scores[j]=score/Math.sqrt(depth)
      max=Math.max(max,scores[j])
    }
    let sum=0
    for(let j=0;j<keys.length;j++) sum+=scores[j]=Math.exp(scores[j]-max)
    for(let j=0;j<keys.length;j++) {
      const p=scores[j]/sum
      for(let k=start;k<start+depth;k++) out[k]+=p*values[j][k]
    }
  }
  return out
}

// The packed representation contains row-wise int8 matrices and F32 scales.
// Bias and normalization parameters stay in full precision.
export function loadEncoder(buffer: ArrayBuffer) {
  const length=new DataView(buffer).getUint32(0,true)
  const meta=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,4,length)))
  if(meta.version!==1 || !Array.isArray(meta.tokens)) throw Error('Invalid encoder')
  const vocab=new Map<string,number>(meta.tokens.map((s:string,i:number)=>[s,i]))
  let offset=4+length
  function vector(n: number) {
    const data=new Float32Array(buffer,offset,n)
    offset+=n*4
    return data
  }
  function matrix(rows: number, cols: number) {
    const scale=vector(rows)
    const result=new Float32Array(rows*cols)
    const quantized=new Int8Array(buffer,offset,result.length)
    offset+=quantized.byteLength
    let k=0
    for(let row=0;row<rows;row++){
      for(let col=0;col<cols;col++,k++) result[k]=scale[row]*quantized[k]
    }
    return result
  }
  const projection=(input=width,output=width)=>linear(matrix(output,input),vector(output))
  const normalize=()=>layerNorm(vector(width),vector(width))
  const lookup=matrix(vocab.size,width)
  const position=matrix(positions,width)
  const segment=vector(width)
  const embeddingNorm=normalize()
  const blocks=Array.from({length:3},(_,index)=>{
    const query=projection(), key=projection(), value=projection()
    const output=projection(), norm=normalize()
    const expand=projection(width,600), reduce=projection(600,width), end=normalize()
    return (input:Tensor[])=>{
      const keys=input.map(key), values=input.map(value)
      // No other output rows are needed from the final block.
      return (index===2 ? input.slice(0,1) : input).map(x=>{
        const attended=norm(output(attention(query(x),keys,values)),x)
        const inner=expand(attended)
        for(let i=0;i<inner.length;i++){
          const a=inner[i]
          inner[i]=0.5*a*(1+Math.tanh(Math.sqrt(2/Math.PI)*(a+0.044715*a*a*a)))
        }
        return end(reduce(inner),attended)
      })
    }
  })
  const references=(meta.examples as [string,string][]).map(([intent,text])=>({intent,text,embedding:vector(width)}))
  if(offset!==buffer.byteLength) throw Error('Invalid encoder length')
  function embed(text:string) {
    const ids=words(text).flatMap(word=>wordPieces(word,vocab))
    if(!ids.length || ids.length>positions-2) return null
    ids.unshift(vocab.get('[CLS]')!)
    ids.push(vocab.get('[SEP]')!)
    let hidden=ids.map((id,index)=>{
      const x=new Float32Array(width)
      for(let i=0;i<width;i++) x[i]=lookup[id*width+i]+position[index*width+i]+segment[i]
      return embeddingNorm(x)
    })
    for(const block of blocks) hidden=block(hidden)
    const cls=hidden[0]
    const norm=Math.sqrt(dot(cls,cls))
    for(let i=0;i<width;i++) cls[i]/=norm
    return cls
  }
  return {embed,references}
}
