import {dot,loadEncoder,words} from './encoder.ts'

export const topics=['staff','reason','peak','cost','demand','queue','data'] as const
export type Topic=typeof topics[number]
export type Intent=Topic|'other'

function fragments(text:string) {
  const result=new Set<string>()
  for(const word of words(text)) {
    if(word.length<3) continue
    const padded=' '+word
    for(let i=0;i<padded.length-2;i++) result.add(padded.slice(i,i+3))
  }
  return result
}

// Centering removes the common direction of short questions. Compare the
// utterance to examples, with a small bonus for shared word fragments.
export function classifier(bytes:ArrayBuffer) {
  const {references,embed}=loadEncoder(bytes)
  const center=new Float32Array(312)
  for(const {embedding} of references){
    for(let i=0;i<center.length;i++) center[i]+=embedding[i]/references.length
  }
  function centered(v:Float32Array) {
    const x=v.map((n,i)=>n-center[i])
    const length=Math.sqrt(dot(x,x))
    return x.map(n=>n/length)
  }
  const bank=references.map(e=>({label:e.intent,vec:centered(e.embedding),pieces:fragments(e.text)}))
  return (input:string):Intent=>{
    const text=words(input).filter(s=>!/[?0-9]/.test(s)).join(' ')
    const embedding=embed(text)
    if(!embedding) return 'other'
    const v=centered(embedding), parts=fragments(text)
    const scores=bank.map(({label,vec,pieces})=>{
      let shared=0
      for(const token of pieces) if(parts.has(token)) shared++
      const overlap=2*shared/Math.max(1,pieces.size+parts.size)
      return {label,score:0.73*dot(v,vec)+0.27*overlap,shared}
    }).sort((a,b)=>b.score-a.score)
    const top=scores[0]
    const other=scores.find(s=>s.label!==top.label)!
    if(top.label==='other'||/живет|живут|населени|выручк|зарплат|анекдот|погод/.test(text)) return 'other'
    if(top.score<0.39 || (top.shared<2 && top.score<0.62)) return 'other'
    // The amount and the headcount are often mentioned in the same question.
    if((top.label==='staff'||top.label==='cost') &&
       /сколько стоит|сколько будет стоить|обойдется|доплат|затрат|по ставке/.test(text)) return 'cost'
    // Distinguish the reason for the headcount from a request for the
    // headcount itself, even when both sets of examples are nearly tied.
    if(top.label==='staff'||top.label==='reason'){
      if(/^(объясни|почему|зачем|откуда|обоснуй|как (вы )?(счит|вычисл|рассчит|определ))/.test(text)) return 'reason'
      if(/^(сколько|когда|что если|хватит ли)/.test(text)) return 'staff'
    }
    if(top.score-other.score<0.02) return 'other'
    return topics.find(t=>t===top.label)??'other'
  }
}
