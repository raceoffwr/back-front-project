import { apiFetch, cabinet, publicDemo } from '../api/transport'
import { useState, useEffect, type FormEvent } from 'react'
import { z } from 'zod'
import { messageFromError, parseResponse } from '../api/response'
import { Table } from './Analytics'

const formats = {
  receipts:['Чеки','external_id,sold_at,amount_kopecks,items'],
  'cashier-shifts':['Смены','cashier_id,starts_at,ends_at'],
  visitors:['Счётчики посетителей','source_id,external_id,observed_at,visitors'],
  service:['Обслуживание','receipt_id,queued_at,started_at,finished_at'],
  recipes:['Рецепты','product_id,effective_on,ingredients'],
  stock:['Остатки','ingredient_id,stock_date,name,unit,on_hand,reserve,pack_size,pack_price_kopecks'],
  metrics:['Показатели','source_id,metric,observed_at,unit,value'],
}
type Kind = keyof typeof formats
const historySchema = z.array(z.object({imported_at:z.iso.datetime({offset:true}),kind:z.string(),received:z.number(),inserted:z.number()}))
const clock = new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'medium',timeZone:'Europe/Moscow'})

export default function ImportData({id}:{id:string}) {
  const [kind,setKind]=useState<Kind>('receipts')
  const [notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [historyError,setHistoryError]=useState('')
  const [refresh,setRefresh]=useState(0)
  const [history,setHistory]=useState<z.infer<typeof historySchema>|null>(null)
  const url='/api/businesses/'+encodeURIComponent(id)+'/imports'
  useEffect(()=>{
    const controller=new AbortController()
    apiFetch(url,{signal:controller.signal}).then(parseResponse).then(result=>{
      if(!controller.signal.aborted){ setHistory(historySchema.parse(result)); setHistoryError('') }
    }).catch(e=>{ if(!controller.signal.aborted) setHistoryError(messageFromError(e)) })
    return ()=>controller.abort()
  },[url,refresh])
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form=event.currentTarget
    const file=new FormData(form).get('file')
    setNotice(''); setError('')
    if (!(file instanceof File) || !file.size || file.size>8*1024*1024 || !/\.(csv|json)$/i.test(file.name)) {
      setError('Выберите непустой CSV или JSON до 8 МиБ.'); return
    }
    setBusy(true)
    try {
      const type=file.name.toLowerCase().endsWith('.csv')?'text/csv':'application/json'
      const result=await parseResponse(await apiFetch(url+'/'+kind,{method:'POST',headers:{'Content-Type':type,'X-Crona-Request':'1'},body:file}))
      const counts=z.object({inserted:z.number(),duplicates:z.number()}).parse(result)
      const saved = cabinet && counts.inserted ? ' Сохранено в облаке.' : ''
      setNotice(`${formats[kind][0]} · добавлено ${counts.inserted}, повторов ${counts.duplicates}.${saved}`)
      form.querySelector('input')!.value=''
      setRefresh(n=>n+1)
    } catch(e) {setError(messageFromError(e))}
    finally {setBusy(false)}
  }
  return <>
    <section className="report-box">
      <div className="report-box-title"><h2>Загрузка данных</h2><span className="report-note">CSV или JSON · до 5 000 записей и 8 МиБ</span></div>
      {publicDemo && <p className="report-note">
        Используйте учебные данные. Первый импорт запустит модуль расчётов в браузере. Изменения исчезнут после перезагрузки.
        {kind === 'receipts' && <> <a className="sample-receipt" download href="/example-receipt.json">Скачать пример чека за 7 декабря 2026 года</a></>}
      </p>}
      {cabinet && <p className="report-note">Файлы сохраняются в облаке этой компании. Лимит — 32 МиБ и 500 загрузок на компанию. Удалите из файлов персональные данные покупателей.</p>}
      <form className="import-form" onSubmit={submit}>
        <label>Тип данных<select value={kind} disabled={busy} onChange={e=>{setKind(e.target.value as Kind);setError('');setNotice('')}}>
          {Object.entries(formats).map(([k,[name]])=><option key={k} value={k}>{name}</option>)}
        </select></label>
        <label>Файл<input type="file" name="file" accept=".json,.csv" required disabled={busy}/></label>
        <button className="primary" disabled={busy}>{busy?'Загружаем…':'Загрузить'}</button>
      </form>
      <p className="fineprint">Заголовок CSV в кодировке UTF-8</p><code className="csv-header">{formats[kind][1]}</code>
      <p className="fineprint">Загружайте данные в формате Crona. Для JSON нужен массив объектов. Дата отчёта определяется временем в файле. Если данные по существующему ключу отличаются, весь пакет отклоняется.</p>
      {notice && <p role="status" className="notice success">{notice}</p>}
      {error && <p role="alert" className="notice error-notice">{error}</p>}
    </section>
    <section className="report-box">
      <div className="report-box-title"><h2>Последние загрузки</h2>
        <button className="sign-out" onClick={()=>setRefresh(n=>n+1)}>Обновить</button></div>
      {historyError ? <p role="alert">{historyError}</p> : !history ? <p>Загружаем историю…</p> : !history.length ? <p>Загрузок ещё нет.</p> :
        <Table title="История импорта" columns={['Время, МСК','Тип','Получено','Добавлено','Повторы']} rows={history.map(h=>[
          clock.format(new Date(h.imported_at)),formats[h.kind as Kind]?.[0]??h.kind,h.received,h.inserted,h.received-h.inserted,
        ])}/>}
    </section>
  </>
}
