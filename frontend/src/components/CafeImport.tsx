import { useState, useRef, useEffect, type FormEvent } from 'react'
import { parse } from 'csv-parse/browser/esm/sync'
import { z } from 'zod'
import { staffingSchema } from '../api/reports'
import { PlanFocus } from './PlanFocus'
import { apiFetch, cabinet, publicDemo } from '../api/transport'
import { messageFromError, parseResponse } from '../api/response'

const count=z.number().int().nonnegative()
const summary=z.object({
  received:count, duplicates:count, would_insert:count, new_receipts:count, new_shifts:count,
  new_revenue_kopecks:count, plan:staffingSchema,
}).refine(r=>r.new_receipts+r.new_shifts===r.would_insert && r.would_insert+r.duplicates===r.received)
const specs={
  receipts:['Чеки','Номер;Время;Рубли','external_id;sold_at;amount_kopecks'],
  shifts:['Смены','Кассир;Начало;Конец','cashier_id;starts_at;ends_at'],
}
type Kind=keyof typeof specs

function instant(value:string, prefix:string) {
  // Excel timestamps without an offset are Moscow wall time. Check the calendar
  // separately so that Date.parse cannot silently move 31 April into May.
  const iso=value.replace(/^(\d\d)\.(\d\d)\.(\d{4}) /,'$3-$2-$1T').replace(' ','T')
  const parts=/^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d(?:\.\d{1,6})?)?(Z|[+-]\d\d:\d\d)?$/.exec(iso)
  if(!parts || !z.iso.date().safeParse(parts[1]).success || !Number.isFinite(Date.parse(parts?.[5] ? iso : iso+'+03:00')))
    throw Error(prefix+'проверьте время, например 07.12.2026 12:30.')
  return parts[1]+'T'+parts[2]+':'+parts[3]+(parts[4]||':00')+(parts[5]||'+03:00')
}

async function convert(file:FormDataEntryValue|null,kind:Kind) {
  const [title,ru,en]=specs[kind]
  if(!(file instanceof File) || !file.size || !/\.csv$/i.test(file.name))
    throw Error(title+' — выберите непустой CSV.')
  if(file.size>8*1024*1024) throw Error(title+' — файл больше 8 МиБ.')
  let rows:string[][]
  try {
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
    const header=raw.trimStart().split(/\r?\n/,1)[0]
    rows=parse(raw,{delimiter:header.includes(';')?';':',',trim:true,skip_empty_lines:true,
      max_record_size:2048,to:5002})
  } catch {
    throw Error(title+' — проверьте кодировку UTF-8, разделитель и число колонок.')
  }
  const header=rows.shift()?.join(';')
  if(header!==ru && header!==en) throw Error(title+' — нужны три колонки в порядке «'+ru+'». Скачайте пример.')
  if(!rows.length || rows.length>5000) throw Error(title+' — допустимо от 1 до 5 000 записей.')
  return rows.map(([id,second,third],index)=>{
    const prefix=title+', запись '+(index+1)+' — '
    if(!id) throw Error(prefix+'нет идентификатора.')
    const time=instant(second,prefix)
    if(kind==='shifts') return {cashier_id:id,starts_at:time,ends_at:instant(third,prefix)}
    const amount=third.replace(',','.')
    if(!(header===ru?/^\d+(\.\d{1,2})?$/:/^\d+$/).test(amount))
      throw Error(prefix+(header===ru?'введите рубли, например 210,50.':'введите целое число копеек.'))
    const [whole,fraction='']=amount.split('.')
    const kopecks=header===ru?Number(whole)*100+Number(fraction.padEnd(2,'0')):Number(whole)
    if(!Number.isSafeInteger(kopecks) || kopecks<=0 || kopecks>2147483647)
      throw Error(prefix+'проверьте сумму продажи.')
    return {external_id:id,sold_at:time,amount_kopecks:kopecks}
  })
}

type Preview={body:string; result:z.infer<typeof summary>; receipts:number; shifts:number; scheduled:boolean}
type Props={id:string;date:string;example:boolean;onPlan:(date:string)=>void}

export default function CafeImport({id,date,example,onPlan}:Props) {
  const mounted=useRef(false)
  useEffect(()=>{mounted.current=true; return ()=>{mounted.current=false}},[])
  const [target,setTarget]=useState(date)
  const [checked,setChecked]=useState<Preview|null>(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const endpoint='/api/businesses/'+encodeURIComponent(id)+'/imports/cafe'
  const headers={'Content-Type':'application/json','X-Crona-Request':'1'}
  const reset=()=>{setChecked(null);setError('')}
  async function check(e:FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if(busy)return
    const input=new FormData(e.currentTarget)
    reset();setBusy(true)
    try{
      const receipts=await convert(input.get('receipts'),'receipts')
      const shifts=await convert(input.get('shifts'),'shifts')
      const body=JSON.stringify([...receipts,...shifts])
      if(receipts.length+shifts.length>5000 || new Blob([body]).size>8388608)
        throw Error('Вместе допустимо 5 000 записей и 8 МиБ. Для больших выгрузок используйте «Импорт данных» по частям.')
      const result=summary.parse(await parseResponse(await apiFetch(endpoint+'/preview?date='+target,{method:'POST',headers,body})))
      if(result.plan.date!==target) throw Error('Проверьте выбранную дату и повторите расчёт.')
      const start=Date.parse(target+'T00:00:00+03:00')
      const scheduled=shifts.some(row=>'starts_at' in row && Date.parse(row.starts_at!)<start+86400000 && Date.parse(row.ends_at!)>start)
      setChecked({body,result,receipts:receipts.length,shifts:shifts.length,scheduled})
    }catch(cause){setError(messageFromError(cause))}
    finally{setBusy(false)}
  }
  async function save(){
    if(!checked || busy) return
    if(!checked.result.would_insert){onPlan(target);return}
    setBusy(true);setError('')
    try{
      const result=await parseResponse(await apiFetch(endpoint,{method:'POST',headers,body:checked.body}))
      z.object({inserted:count,duplicates:count}).parse(result)
      if(mounted.current) onPlan(target)
    }catch(cause){setError(messageFromError(cause));setChecked(null)}
    finally{setBusy(false)}
  }
  return <section className="report-box cafe-import">
    <h2>План смены по двум файлам</h2>
    <p>Возьмите чеки и время работы кассиров за четыре недели. В файл смен добавьте график на день, который хотите проверить. Камеры не нужны.</p>
    {publicDemo ? <p className="cafe-warning">Только учебные данные. После перезагрузки изменения исчезнут.
      {example && <> Чтобы не смешивать данные с «Кафе у парка», <a href="#businesses">создайте отдельное кафе</a>.</>}</p> :
      <p className="report-note">Используйте коды кассиров без фамилий и удалите сведения о покупателях. {cabinet?'После подтверждения оба файла сохранятся в кабинете компании.':''}</p>}
    <form onSubmit={check} onChange={reset} aria-busy={busy}>
      <div className="pair-fields">
        {(['receipts','shifts'] as const).map((kind,i)=><div key={kind}>
          <label>{i+1}. {specs[kind][0]}<input type="file" name={kind} accept=".csv" disabled={busy}/></label>
          <code>{specs[kind][1]}</code>
          <a download href={'/cafe-'+kind+'.csv'}>Скачать пример {i?'смен':'чеков'}</a>
        </div>)}
      </div>
      <p className="report-note">CSV в UTF-8, разделитель «;». Время московское, например 07.12.2026 12:30. Одна строка на чек или интервал работы. До 5 000 строк и 8 МиБ вместе. Примеры рассчитаны на 7 декабря 2026 года.</p>
      <div className="cafe-fields">
        <label>Дата плана<input type="date" value={target} min="0001-01-01" max="9999-12-31" required disabled={busy} onChange={e=>setTarget(e.target.value)}/></label>
        <button className="primary" disabled={busy}>{busy?'Обрабатываем…':'Проверить оба файла'}</button>
      </div>
    </form>
    {error && <p role="alert" className="notice error-notice">{error}</p>}
    {checked && <>
    <section className="import-preview" role="status">
      <strong>Проверено без сохранения</strong>
      <p>Новых чеков — {checked.result.new_receipts} из {checked.receipts}. Смен — {checked.result.new_shifts} из {checked.shifts}. Повторов — {checked.result.duplicates}. К выручке по всем датам — {(checked.result.new_revenue_kopecks/100).toLocaleString('ru-RU',{style:'currency',currency:'RUB'})}.</p>
      {!checked.scheduled && <p className="cafe-warning">В файле нет смен на выбранную дату. Проверьте дату или добавьте график. Без него нельзя точно оценить нехватку.</p>}
      <p>План на {target.split('-').reverse().join('.')} уже доступен ниже. Если это пробный график, проверьте его без сохранения. Для сравнения недель сохраняйте только фактически отработанные смены.</p>
      <button className="primary" disabled={busy} onClick={save}>{checked.result.would_insert?'Сохранить и открыть план':'Открыть план без повтора'}</button>
    </section>
    <PlanFocus data={checked.result.plan}/>
    </>}
  </section>
}
