import {useEffect, useState, type ReactNode} from 'react'
import {forgetAccount, identity, selectAccount, type Identity} from '../api/cloud'

type Props = {children: (email:string,account:string) => ReactNode}

export default function CloudAccess({children}:Props) {
  const [user,setUser] = useState<Identity | null>(null)
  const [busy,setBusy] = useState(true)
  const [failed,setFailed] = useState(false)
  const [attempt,setAttempt] = useState(0)

  useEffect(()=>{
    let current=true
    function expire() {
      current=false
      forgetAccount()
      setUser(null)
      setBusy(false)
    }
    async function check() {
      try {
        const next=await identity()
        if (!current) return
        if (next?.account) selectAccount(next.account)
        else forgetAccount()
        setUser(next)
      } catch {
        if (current) { expire(); setFailed(true) }
      } finally {
        if (current) setBusy(false)
      }
    }
    function resume() {
      if (document.visibilityState==='visible' && current) void check()
    }
    function leave() {
      // Do not redisplay a private workspace from back/forward cache.
      document.documentElement.style.visibility='hidden'
      expire()
    }
    function restore(e:PageTransitionEvent) { if (e.persisted) location.reload() }
    window.addEventListener('crona-expired',expire)
    window.addEventListener('pagehide',leave)
    window.addEventListener('pageshow',restore)
    document.addEventListener('visibilitychange',resume)
    void check()
    return ()=>{
      current=false
      window.removeEventListener('crona-expired',expire)
      window.removeEventListener('pagehide',leave)
      window.removeEventListener('pageshow',restore)
      document.removeEventListener('visibilitychange',resume)
    }
  },[attempt])

  async function register() {
    setFailed(false)
    setBusy(true)
    try {
      const next = await identity(true)
      if (next?.account) selectAccount(next.account)
      setUser(next)
    } catch {setFailed(true)}
    finally {setBusy(false)}
  }

  if (user?.account) return <>{children(user.email,user.account)}</>
  return <main className="access-page">
    <section className="access-box cloud-gate">
      <a className="brand" href="/" aria-label="Crona"><img src="/crona-logo.png" alt="Crona" /></a>
      <h1>{user?'Создайте кабинет':'Личный кабинет'}</h1>
      {user ? <p>Профиль <strong>{user.email}</strong>. Добавьте компанию и загружайте чеки, смены и остатки. Данные будут храниться в облаке и доступны только вам.</p>
        : <p>Войдите через ChatGPT, чтобы создать кабинет или открыть свои компании с любого устройства.</p>}
      {failed && <div role="alert" className="notice error-notice">Не удалось подключиться.
        <button onClick={()=>{setFailed(false);setBusy(true);setAttempt(n=>n+1)}}>Повторить</button></div>}
      {busy ? <p role="status">Подключение…</p> : user ?
        <button type="button" className="primary" onClick={register}>Создать кабинет</button> :
        <a className="primary" target="_top" href="/signin-with-chatgpt?return_to=%2F%3Faccount%3D1">Войти через ChatGPT</a>}
      <nav><a href="/">Открыть демо</a>
        {user && <a target="_top" href="/signout-with-chatgpt?return_to=%2F">Сменить аккаунт</a>}</nav>
    </section>
  </main>
}
