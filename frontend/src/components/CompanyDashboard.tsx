import { cabinet, publicDemo, exampleDate, exampleId } from '../api/transport'
import { useEffect, useRef, useState } from 'react'
import { getReport, tabs, type Report, type ReportTab } from '../api/reports'
import { messageFromError } from '../api/response'
import Analytics from './Analytics'
import ImportData from './ImportData'
import './reports.css'

const moscowDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
})
const today = () => moscowDate.format(new Date())
const validDate = (date:string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
  new Date(date).toISOString().slice(0,10)===date && date>='0001-01-01'

function ReportPanel({ id, date, tab }: { id: string; date: string; tab: ReportTab }) {
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    getReport(id, date, tab, controller.signal).then(result => {
      if (!controller.signal.aborted) setReport(result)
    }).catch(cause => {
      if (!controller.signal.aborted) setError(messageFromError(cause))
    })
    return () => controller.abort()
  }, [id, date, tab, attempt])
  if (error) return <div className="notice error-notice" role="alert">{error}
    <button onClick={() => { setError(''); setAttempt(n => n + 1) }}>Повторить</button>
  </div>
  if (!report) return <p className="empty-state" role="status">{cabinet?'Загружаем данные и рассчитываем отчёт…':publicDemo?'Готовим отчёт в браузере…':'Загружаем отчёт…'}</p>
  return <Analytics report={report}/>
}

type Tab = ReportTab | 'imports'
export default function CompanyDashboard({ businessId, name, admin }: { businessId: string; name?: string; admin:boolean }) {
  const example=publicDemo && businessId===exampleId
  const [date, setDate] = useState(() => {
    const date=new URLSearchParams(location.search).get('date')||''
    return validDate(date)?date:example?exampleDate:today()
  })
  const [tab, setTab] = useState<Tab>('sales')
  const [version,setVersion]=useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  useEffect(() => {
    document.title = `${tab==='imports'?'Импорт':tabs[tab][0]} · ${name || 'Компания'} · CRONA`
    return () => { document.title = 'Компании · CRONA' }
  }, [name, tab])
  useEffect(()=>{
    if (validDate(date)) {
      const url = new URL(location.href)
      url.searchParams.set('date',date)
      window.history.replaceState(null,'',url)
    }
  },[date])
  return <main className="dashboard">
    <div className="dashboard-tools">
      {admin ? <a className="back-link" href="#businesses">Все компании</a> : <span className="eyebrow">Отчёты компании</span>}
      <button className="sign-out" onClick={()=>setTab(tab==='imports'?'sales':'imports')}>{tab==='imports'?'К отчётам':'Импорт данных'}</button>
    </div>
    <div className="dashboard-heading">
      <h1 ref={heading} tabIndex={-1}>{name || 'Отчёты компании'}</h1>
      {tab!=='imports' && <div className="date-tools">
        <label className="report-date">Дата отчёта · Москва
          <input type="date" min="0001-01-01" max="9999-12-31" value={date} onChange={event => setDate(event.target.value)} />
        </label>
        {example ? <div className="demo-dates" role="group" aria-label="Дни с примерами">{['06','07','08'].map(day=>
          <button key={day} aria-pressed={date==='2026-12-'+day} onClick={()=>setDate('2026-12-'+day)}>{Number(day)} дек</button>)}</div> :
          <button className="sign-out" onClick={()=>{setDate(today());setVersion(n=>n+1)}}>Сегодня</button>}
        {!example && <button className="sign-out" aria-label="Обновить отчёт" onClick={()=>setVersion(n=>n+1)}>Обновить</button>}
      </div>}
    </div>
    {tab==='imports' ? <ImportData id={businessId}/> : <>
      <div className="report-tabs" role="group" aria-label="Выбор отчёта">
        {(Object.keys(tabs) as ReportTab[]).map(t=>
          <button key={t} type="button" aria-pressed={tab===t} onClick={()=>setTab(t)}>{tabs[t][0]}</button>)}
      </div>
      {validDate(date) ? <ReportPanel key={`${tab}/${date}/${version}`} id={businessId} date={date} tab={tab} />
        : <p className="empty-state">Выберите дату отчёта.</p>}
    </>}
  </main>
}
