import { cabinet, hosted, publicDemo, exampleId, review } from './api/transport'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { createBusiness, getBusinesses, type Business } from './api/businesses'
import Access, { type Session } from './components/Access'
import BusinessCard from './components/BusinessCard'
import BusinessForm from './components/BusinessForm'
import CompanyDashboard from './components/CompanyDashboard'
import { messageFromError } from './api/response'

function reportIdFromHash() {
  if ((publicDemo || review) && !window.location.hash) return exampleId
  const match = /^#businesses\/([a-zA-Z0-9-]+)$/.exec(window.location.hash)
  return match?.[1] ?? null
}

const latestBusinessIdKey = 'crona:last-created-business-id'
const CloudAccess = lazy(()=>import('./components/CloudAccess'))
const Invitations = lazy(()=>import('./components/Team').then(module=>({default:module.Invitations})))

export default function App() {
  if (cabinet) return <Suspense fallback={<p className="empty-state">Открываем кабинет…</p>}>
    <CloudAccess>{(login, account, logout)=>
      <Workspace key={account} login={login} session={{admin:true,secured:true}} logout={logout}/>
    }</CloudAccess>
  </Suspense>
  if (publicDemo) return <Workspace session={{admin:true,secured:false}} logout={()=>{}}/>
  return <Access>{(session, logout) => <Workspace session={session} logout={logout} />}</Access>
}

function Workspace({session, logout, login}: {session:Session; logout:()=>void; login?:string}) {
  const [selectedId, setReportId] = useState(reportIdFromHash)
  const [businesses, setBusinesses] = useState<Business[]>([])
  // Only the example exists after a reload or when opening a shared URL.
  const expiredDemo = publicDemo && selectedId && selectedId !== exampleId &&
    !businesses.some(company => company.id === selectedId)
  const reportId = expiredDemo ? exampleId : session.admin ? selectedId : session.business_id
  useEffect(() => {
    if (expiredDemo) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
      setReportId(exampleId)
    }
  }, [expiredDemo])
  useEffect(() => {
    const navigate = () => setReportId(reportIdFromHash())
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])

  useEffect(() => {
    if (!reportId && window.location.hash === '#businesses') {
      document.getElementById('list-title')?.focus()
    }
  }, [reportId])

  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [lastCreatedId, setLastCreatedId] = useState<string | null>(() => {
    if (publicDemo || cabinet) return null
    try { return localStorage.getItem(latestBusinessIdKey) } catch { return null }
  })

  const loadBusinesses = useCallback(async (signal?: AbortSignal) => {
    setIsLoading(true)
    setLoadError(null)
    try {
      setBusinesses(await getBusinesses(signal))
    } catch (error) {
      if (signal?.aborted) return
      setLoadError(messageFromError(error))
    } finally {
      if (!signal?.aborted) setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!session.admin) return
    const controller = new AbortController()
    void loadBusinesses(controller.signal)
    return () => controller.abort()
  }, [loadBusinesses, session.admin])

  useEffect(()=>{
    if (!cabinet) return
    const refresh = () => { if (!document.hidden) void loadBusinesses() }
    window.addEventListener('crona-access-change',refresh)
    document.addEventListener('visibilitychange',refresh)
    const timer=window.setInterval(refresh,60000)
    return ()=>{
      window.removeEventListener('crona-access-change',refresh)
      document.removeEventListener('visibilitychange',refresh)
      window.clearInterval(timer)
    }
  },[loadBusinesses])

  async function handleCreate(name: string) {
    setIsSaving(true)
    setSaveError(null)
    try {
      const business = await createBusiness(name)
      setBusinesses((current) => [business, ...current.filter((item) => item.id !== business.id)])
      setLoadError(null)
      if (publicDemo || cabinet) {
        window.location.hash='businesses/'+business.id
        return
      }
      setLastCreatedId(business.id)
      try { localStorage.setItem(latestBusinessIdKey, business.id) } catch { /* Доступ к хранилищу может быть запрещён. */ }
    } catch (error) {
      setSaveError(messageFromError(error))
      throw error
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="page-shell">
      <header className="site-header">
        <a className="brand" href="#top" aria-label="CRONA — к началу страницы">
          <img src="/crona-logo.png" alt="" />
        </a>
        <span className="header-caption">ПРОДАЖИ И СМЕНЫ В КАФЕ</span>
        {hosted && publicDemo ? <a className="primary account-link" href="/?account=1">Личный кабинет</a>
          : publicDemo && <a className="demo-link" href={'#businesses/'+exampleId}>Демо кафе</a>}
        {cabinet ? <nav className="account-nav"><a href="/">Демо</a>
          <button className="sign-out" onClick={logout}>Выйти</button>
        </nav> : session.secured && <button className="sign-out" onClick={logout}>Выйти</button>}
        {!publicDemo && !session.secured && !reportId && <a className="header-link" href="#businesses">Смотреть список <span aria-hidden="true">↗</span></a>}
      </header>

      {publicDemo && <aside className="demo-info"><strong>Демонстрация</strong><span>Учебные данные. Изменения видны только в этой вкладке и исчезнут после перезагрузки.</span></aside>}
      {cabinet && <aside className="demo-info"><strong>{review?'Тестовый кабинет':'Личный кабинет'}</strong>
        <span className="user-login">{login}</span>{review && <span>Учебные данные за 6–8 декабря 2026 года. Для пробной загрузки файлов откройте «Демо».</span>}</aside>}
      {reportId ? (
        cabinet && !businesses.some(b => b.id === reportId)
          ? <main className="dashboard">{isLoading ? <p role="status">Загружаем компании…</p> :
            <><p role="alert">{loadError || 'Компания не найдена в этом кабинете.'}</p><a className="back-link" href="#businesses">Все компании</a></>}</main>
          : <CompanyDashboard key={reportId} businessId={reportId} admin={session.admin} role={businesses.find(b=>b.id===reportId)?.role} name={session.admin ? businesses.find(b => b.id === reportId)?.name ?? (publicDemo && reportId===exampleId?'Кафе у парка':undefined) : session.business_name} />
      ) : <main id="top">
        {cabinet ? <section className="cabinet-intro">
          <h1>{review?'Учебное кафе':'Мои компании'}</h1>
          <p>{review?'Откройте отчёты, чтобы посмотреть продажи и план смены.':'Добавьте компанию или откройте её отчёты. Компании и загруженные данные сохраняются в облаке.'}</p>
        </section> : <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <div className="hero-kicker"><span className="status-dot" /> РЕЕСТР КОМПАНИЙ</div>
            <h1 id="hero-title">Когда открыть<br /><em>вторую кассу?</em></h1>
            <p>Сопоставьте чеки с графиком кассиров. Crona покажет, в какое время стоит усилить смену в кафе самообслуживания. Для расчёта камеры не нужны.</p>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="hero-logo"><img src="/crona-logo.png" alt="" /></div>

            <span className="art-label art-label-bottom">CRONA © 2026</span>
          </div>
        </section>}

        {cabinet && !review && <Suspense fallback={null}><Invitations onChange={loadBusinesses}/></Suspense>}
        {!review && <BusinessForm onCreate={handleCreate} isSaving={isSaving} error={saveError} />}

        <section className="list-section" id="businesses" aria-labelledby="list-title">
          <div className="list-heading">
            <div>
              <span className="eyebrow">КАТАЛОГ</span>
              <h2 id="list-title" tabIndex={-1}>Компании <span className="count">{businesses.length}</span></h2>
            </div>
            <button className="refresh-button" type="button" onClick={() => void loadBusinesses()} disabled={isLoading}>
              <span aria-hidden="true">↻</span> {isLoading ? 'Загрузка…' : 'Обновить список'}
            </button>
          </div>

          {loadError && <div className="notice error-notice" role="alert">{loadError} <button onClick={() => void loadBusinesses()}>Повторить</button></div>}
          {lastCreatedId && <p className="saved-note">ID последней добавленной компании сохранён в этом браузере: <code>{lastCreatedId}</code></p>}
          {isLoading && businesses.length === 0 ? (
            <div className="empty-state" role="status">Загружаем компании…</div>
          ) : businesses.length === 0 ? (
            <div className="empty-state">Пока нет компаний. Добавьте первую через форму выше.</div>
          ) : (
            <div className="business-grid">
              {businesses.map((business, index) => <BusinessCard key={business.id} business={business} index={index} />)}
            </div>
          )}
        </section>
      </main>}

      <footer className="site-footer"><span>Crona</span><span>Продажи и смены в кафе</span></footer>
    </div>
  )
}
