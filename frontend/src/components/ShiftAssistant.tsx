import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import type { Staffing } from '../api/reports'
import { answer, type Answer } from '../assistant/answers'
import type { Topic } from '../assistant/match'
import { windowLabel } from './reportTime'
import './assistant.css'

type Props={field:RefObject<HTMLInputElement|null>; data:Staffing; hour:number; limit:string; price:string; onHour:(hour:number)=>void}
const shortcuts:[Topic,string][]=[
  ['reason','Почему столько кассиров?'],
  ['staff','Когда усилить смену?'],
  ['cost','Сколько это стоит?'],
  ['demand','Сколько чеков ждать?'],
  ['peak','Когда пик?'],
  ['queue','Как проверить очередь?'],
]

export default function ShiftAssistant(props:Props){
  const [question,setQuestion]=useState('')
  const [result,setResult]=useState<Answer|null>(null)
  const [pending,setPending]=useState(false)
  const [error,setError]=useState(false)
  const worker=useRef<Worker|null>(null)
  const timer=useRef<number|undefined>(undefined)
  const {hour,data,field}=props
  const estimate=data.hourly[hour].estimate

  useEffect(()=>()=>{
    window.clearTimeout(timer.current)
    worker.current?.terminate()
    worker.current=null
  },[])

  function ask(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    const text=question.trim()
    if(!text || pending) return
    field.current?.blur()
    setPending(true)
    setResult(null)
    setError(false)

    function fail(){
      window.clearTimeout(timer.current)
      worker.current?.terminate()
      worker.current=null
      setError(true)
      setPending(false)
    }
    try {
      worker.current??=new Worker(new URL('../assistant/worker.ts',import.meta.url),{type:'module'})
      worker.current.onerror=fail
      worker.current.onmessage=({data})=>{
        if(!data.intent) return fail()
        window.clearTimeout(timer.current)
        setPending(false)
        setResult(answer(data.intent,text,props))
      }
      timer.current=window.setTimeout(fail,45000)
      worker.current.postMessage(text)
    } catch { fail() }
  }
  return <section className="shift-assistant" aria-label="ИИ-помощник по сменам">
    <div className="assistant-heading">
      <h3>Спросить о смене</h3>
      <span>ИИ-помощник · RuBERT</span>
    </div>
    <p className="assistant-hint">Разберём {windowLabel(hour)} или другой час этой даты.
      {estimate && <> Ожидаемое число чеков по истории — <strong>{estimate.receipts}</strong>.</>}</p>
    <form onSubmit={ask} aria-busy={pending}>
      <input ref={field} aria-label="Вопрос о смене" aria-describedby="assistant-local" type="text"
        placeholder="Хватит ли двух касс в 12:00?" autoComplete="off" spellCheck={false}
        maxLength={180} value={question} disabled={pending}
        onChange={event=>{setQuestion(event.target.value); setResult(null); setError(false)}}/>
      <button className="primary" type="submit" disabled={!question.trim()||pending}>{pending?'Разбираю…':'Спросить'}</button>
    </form>
    <div className="assistant-prompts" role="group" aria-label="Готовые вопросы">
      {shortcuts.map(([topic,text])=><button type="button" key={topic} disabled={pending}
        onClick={()=>{setQuestion('');setError(false);setResult(answer(topic,'',props))}}>{text}</button>)}
    </div>
    <div aria-live="polite">
      {pending && <p>Разбираю вопрос в браузере. Первая загрузка модели может занять несколько секунд.</p>}
      {error && <p role="alert">Не удалось запустить модель. Попробуйте ещё раз или выберите готовый вопрос выше. Расчёты доступны.</p>}
      {result && <div className="assistant-reply">
        <strong>{result.title}</strong>
        <p>{result.explanation}</p>
        {result.note && <p>{result.note}</p>}
        <div className="assistant-actions">
          {result.hour!==undefined && hour!==result.hour &&
            <button type="button" onClick={()=>props.onHour(result.hour!)}>Показать {windowLabel(result.hour)} в плане</button>}
          <button type="button" onClick={()=>{setResult(null);setQuestion('');field.current?.focus()}}>Другой вопрос</button>
        </div>
      </div>}
    </div>
    <p id="assistant-local">Вопрос остаётся в браузере. Для первого вопроса загрузится модель (4,5 МБ). Цифры берём из отчёта. Ответы не меняют график.</p>
  </section>
}
