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
const count = z.number().int().nonnegative()
const previewSchema = z.object({
  received:count.positive(), would_insert:count, duplicates:count, new_revenue_kopecks:count.optional(),
}).refine(data=>data.received===data.would_insert+data.duplicates)
type Preview = z.infer<typeof previewSchema>
const rubles = new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:0,maximumFractionDigits:2})

function PreviewSummary({result}:{result:Preview}) {
  return <section className="import-preview" role="status" aria-label="Результат проверки">
    <strong>{result.would_insert ? 'Файл проверен. Данные ещё не сохранены.' : 'Все записи уже есть. Загружать файл повторно не нужно.'}</strong>
    <dl>
      <div><dt>В файле</dt><dd>{result.received}</dd></div>
      <div><dt>Будет добавлено</dt><dd>{result.would_insert}</dd></div>
      <div><dt>Повторы</dt><dd>{result.duplicates}</dd></div>
      {result.new_revenue_kopecks!==undefined && <div><dt>К выручке</dt><dd>{rubles.format(result.new_revenue_kopecks/100)}</dd></div>}
    </dl>
    {result.would_insert>0 && <p>Нажмите «Загрузить», чтобы сохранить новые записи. Перед сохранением Crona ещё раз проверит файл.</p>}
  </section>
}

export default function ImportData({id,openCafe}:{id:string;openCafe:()=>void}) {
  const [kind,setKind]=useState<Kind>('receipts')
  const [notice,setNotice]=useState('')
  const [action,setAction]=useState<'check'|'save'|null>(null)
  const busy=action!==null
  const [preview,setPreview]=useState<Preview|null>(null)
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
  function clearFeedback() {
    setNotice(''); setError(''); setPreview(null)
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form=event.currentTarget
    // Only an explicit click on the upload button can save the file.
    const check=(event.nativeEvent as SubmitEvent).submitter?.getAttribute('value')!=='save'
    const file=new FormData(form).get('file')
    clearFeedback()
    if (!(file instanceof File) || !file.name) return setError('Выберите файл CSV или JSON.')
    if (!file.size) return setError('Файл пуст. Выберите файл с записями.')
    if (file.size>8*1024*1024) return setError('Файл больше 8 МиБ. Разделите его на несколько файлов.')
    if (!/\.(csv|json)$/i.test(file.name)) return setError('Поддерживаются только файлы CSV и JSON.')
    setAction(check?'check':'save')
    try {
      const type=file.name.toLowerCase().endsWith('.csv')?'text/csv':'application/json'
      const path=url+'/'+kind+(check?'/preview':'')
      const result=await parseResponse(await apiFetch(path,{method:'POST',headers:{'Content-Type':type,'X-Crona-Request':'1'},body:file}))
      if (check) {
        const summary=previewSchema.safeParse(result)
        if (!summary.success || (kind==='receipts' && summary.data.new_revenue_kopecks===undefined))
          throw new Error('Не удалось получить итог проверки. Обновите страницу и повторите попытку.')
        setPreview(summary.data)
        return
      }
      const counts=z.object({inserted:count,duplicates:count}).parse(result)
      const saved = cabinet && counts.inserted ? ' Сохранено в облаке.' : ''
      setNotice(`${formats[kind][0]} · добавлено ${counts.inserted}, повторов ${counts.duplicates}.${saved}`)
      form.querySelector('input')!.value=''
      setRefresh(n=>n+1)
    } catch(e) {setError(messageFromError(e))}
    finally {setAction(null)}
  }
  return <>
    <section className="report-box">
      <div className="report-box-title"><h2>Загрузка данных</h2><button className="sign-out" onClick={openCafe}>Загрузить чеки и смены вместе</button><span className="report-note">CSV или JSON · до 5 000 записей и 8 МиБ</span></div>
      {publicDemo && <p className="report-note">
        Используйте учебные данные. Первая проверка или загрузка может занять несколько секунд. Изменения исчезнут после перезагрузки.
        {kind === 'receipts' && <> <a className="sample-receipt" download href="/example-receipt.json">Скачать пример чека за 7 декабря 2026 года</a></>}
      </p>}
      {cabinet && <p className="report-note">Файлы сохраняются в облаке этой компании. Лимит — 32 МиБ и 500 загрузок на компанию. Удалите из файлов персональные данные покупателей.</p>}
      <form className="import-form" onSubmit={submit} noValidate aria-busy={busy}>
        <label>Тип данных<select value={kind} disabled={busy} onChange={e=>{setKind(e.target.value as Kind);clearFeedback()}}>
          {Object.entries(formats).map(([k,[name]])=><option key={k} value={k}>{name}</option>)}
        </select></label>
        <label>Файл<input type="file" name="file" accept=".json,.csv" required disabled={busy} onChange={clearFeedback}
          aria-invalid={Boolean(error)} aria-describedby={error?'import-error':preview?undefined:'check-help'}/></label>
        <div className="import-actions">
          <button type="submit" className="sign-out" value="check" disabled={busy}>{action==='check'?'Проверяем…':'Проверить'}</button>
          <button type="submit" className="primary" value="save" disabled={busy}>{action==='save'?'Загружаем…':'Загрузить'}</button>
        </div>
      </form>
      {preview && <PreviewSummary result={preview}/>}
      {notice && <p role="status" className="notice success">{notice}</p>}
      {error && <p role="alert" className="notice error-notice" id="import-error">{error}</p>}
      {!preview && <p className="fineprint" id="check-help">Нажмите «Проверить», чтобы увидеть новые записи{kind==='receipts'?', повторы и сумму новых чеков':' и повторы'} без сохранения.</p>}
      <p className="fineprint">Заголовок CSV в кодировке UTF-8</p><code className="csv-header">{formats[kind][1]}</code>
      <p className="fineprint">Загружайте данные в формате Crona. Для JSON нужен массив объектов. Дата отчёта определяется временем в файле. Если данные по существующему ключу отличаются, весь пакет отклоняется.</p>
    </section>
    <section className="report-box import-history">
      <div className="report-box-title"><h2>Последние загрузки</h2>
        <button className="sign-out" onClick={()=>setRefresh(n=>n+1)}>Обновить</button></div>
      {historyError ? <p role="alert">{historyError}</p> : !history ? <p>Загружаем историю…</p> : !history.length ? <p>Загрузок ещё нет.</p> :
        <Table title="История импорта" columns={['Время, МСК','Тип','Получено','Добавлено','Повторы']} rows={history.map(h=>[
          clock.format(new Date(h.imported_at)),h.kind==='cafe'?'Чеки и смены':formats[h.kind as Kind]?.[0]??h.kind,
          <><span className="mobile-count">Получено</span>{h.received}</>,
          <><span className="mobile-count">Добавлено</span>{h.inserted}</>,
          <><span className="mobile-count">Повторы</span>{h.received-h.inserted}</>,
        ])}/>}
    </section>
  </>
}
