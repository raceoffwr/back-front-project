import { cabinet, publicDemo, exampleDate, exampleId, review } from '../api/transport'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import {roleNames, type BusinessRole} from '../api/businesses'
import { getReport, tabs, type Report, type ReportTab } from '../api/reports'
import { messageFromError } from '../api/response'
import Analytics from './Analytics'
import ImportData from './ImportData'
import './reports.css'
import './cafe.css'

const moscowDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
})
const today = () => moscowDate.format(new Date())
const validDate = (date:string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
  new Date(date).toISOString().slice(0,10)===date && date>='0001-01-01'

function ReportPanel({ id, date, tab, open, mayImport }: { id: string; date: string; tab: ReportTab; open:(tab:Tab)=>void; mayImport:boolean }) {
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
  return <Analytics report={report} open={open} mayImport={mayImport}/>
}

const Team = lazy(()=>import('./Team'))
const CafeImport = lazy(()=>import('./CafeImport'))
export type Tab = ReportTab | 'imports' | 'team' | 'cafe'
export default function CompanyDashboard({ businessId, name, admin, role }: { businessId: string; name?: string; admin:boolean; role?:BusinessRole }) {
  const example=(publicDemo || review) && businessId===exampleId
  const [date, setDate] = useState(() => {
    const date=new URLSearchParams(location.search).get('date')||''
    if (review && !/^2026-12-0[678]$/.test(date)) return exampleDate
    return validDate(date)?date:example?exampleDate:today()
  })
  const [selected, setTab] = useState<Tab>(() => {
    const target=new URLSearchParams(location.search).get('report')
    return target && Object.hasOwn(tabs,target) ? target as ReportTab : 'sales'
  })
  const mayImport=!cabinet || role==='owner' || role==='editor'
  const tab = ((selected==='imports' || selected==='cafe') && !mayImport) || (selected==='team' && role!=='owner') ? 'sales' : selected
  const [version,setVersion]=useState(0)
  function switchView(next:Tab) {
    setTab(next)
    window.scrollTo(0,0)
  }
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  useEffect(() => {
    const url=new URL(location.href)
    if(url.searchParams.has('report') && url.searchParams.get('report')!==tab){
      url.searchParams.delete('report')
      window.history.replaceState(null,'',url)
    }
    document.title = `${tab==='team'?'Сотрудники':tab==='cafe'?'Чеки и смены':tab==='imports'?'Импорт':tabs[tab][0]} · ${name || 'Компания'} · CRONA`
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
      <div className="company-actions">
        {role && <strong className="role-label">{roleNames[role]}</strong>}
        {tab==='imports'||tab==='team'||tab==='cafe'
          ? <button className="sign-out" onClick={()=>setTab('sales')}>К отчётам</button>
          : <>
            {cabinet && role==='owner' && <button className="sign-out" onClick={()=>setTab('team')}>Сотрудники</button>}
            {mayImport && <button className="sign-out" onClick={()=>setTab('cafe')}>Чеки и смены</button>}
            {mayImport && <button className="sign-out" onClick={()=>setTab('imports')}>Импорт данных</button>}
          </>}
      </div>
    </div>
    <div className="dashboard-heading">
      <h1 ref={heading} tabIndex={-1}>{name || 'Отчёты компании'}</h1>
      {tab!=='imports' && tab!=='team' && tab!=='cafe' && <div className="date-tools">
        {review ? <span className="report-date">Дата отчёта · Москва</span> : <label className="report-date">Дата отчёта · Москва
          <input type="date" min="0001-01-01" max="9999-12-31" value={date} onChange={event => setDate(event.target.value)} />
        </label>}
        {example ? <div className="demo-dates" role="group" aria-label="Дни с примерами">{['06','07','08'].map(day=>
          <button key={day} aria-pressed={date==='2026-12-'+day} onClick={()=>setDate('2026-12-'+day)}>{Number(day)} дек</button>)}</div> :
          <button className="sign-out" onClick={()=>{setDate(today());setVersion(n=>n+1)}}>Сегодня</button>}
        {!example && <button className="sign-out" aria-label="Обновить отчёт" onClick={()=>setVersion(n=>n+1)}>Обновить</button>}
      </div>}
    </div>
    {tab==='team' ? <Suspense fallback={<p>Загружаем сотрудников…</p>}><Team id={businessId}/></Suspense> :
      tab==='cafe' ? <Suspense fallback={<p>Открываем форму…</p>}>
        <CafeImport id={businessId} date={validDate(date)?date:today()} example={example}
          onPlan={target=>{setDate(target);switchView('staffing')}}/>
      </Suspense> : tab==='imports' ? <ImportData id={businessId} openCafe={()=>switchView('cafe')}/> : <>
      <div className="report-tabs" role="group" aria-label="Выбор отчёта">
        {(Object.keys(tabs) as ReportTab[]).map(t=>
          <button key={t} type="button" aria-pressed={tab===t} onClick={()=>setTab(t)}>{tabs[t][0]}</button>)}
      </div>
      {validDate(date) ? <ReportPanel key={`${tab}/${date}/${version}`} id={businessId} date={date} tab={tab} open={switchView} mayImport={mayImport} />
        : <p className="empty-state">Выберите дату отчёта.</p>}
    </>}
  </main>
}
