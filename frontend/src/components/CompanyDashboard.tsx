import { useEffect, useRef, useState } from 'react'
import { getReport, type Report, type ReportTab } from '../api/reports'
import { messageFromError } from '../api/response'
import SalesReport from './SalesReport'
import StaffingReport from './StaffingReport'
import './reports.css'

const moscowDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
})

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
  if (!report) return <p className="empty-state" role="status">Загружаем отчёт…</p>
  return report.tab === 'sales' ? <SalesReport data={report.data} /> : <StaffingReport data={report.data} />
}

export default function CompanyDashboard({ businessId, name }: { businessId: string; name?: string }) {
  const [date, setDate] = useState(() => moscowDate.format(new Date()))
  const [tab, setTab] = useState<ReportTab>('sales')
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  useEffect(() => {
    document.title = `${tab === 'sales' ? 'Продажи' : 'План смены'} · ${name || 'Компания'} · CRONA`
    return () => { document.title = 'Компании · CRONA' }
  }, [name, tab])
  return <main className="dashboard">
    <a className="back-link" href="#businesses">← Все компании</a>
    <div className="dashboard-heading">
      <h1 ref={heading} tabIndex={-1}>{name || 'Отчёты компании'}</h1>
      <label className="report-date">Дата отчёта · Москва
        <input type="date" min="0001-01-01" max="9999-12-31" value={date} onChange={event => setDate(event.target.value)} />
      </label>
    </div>
    <div className="report-tabs" role="group" aria-label="Выбор отчёта">
      <button type="button" aria-pressed={tab === 'sales'} onClick={() => setTab('sales')}>Продажи</button>
      <button type="button" aria-pressed={tab === 'staffing'} onClick={() => setTab('staffing')}>План смены</button>
    </div>
    {/^\d{4}-\d{2}-\d{2}$/.test(date) ? <ReportPanel key={`${tab}/${date}`} id={businessId} date={date} tab={tab} />
      : <p className="empty-state">Выберите дату отчёта.</p>}
  </main>
}
