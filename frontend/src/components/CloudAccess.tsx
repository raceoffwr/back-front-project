import {useEffect, useState, type FormEvent, type ReactNode} from 'react'
import {authenticate, forgetAccount, identity, selectAccount, signOut, type Identity} from '../api/cloud'
import {messageFromError} from '../api/response'
import {review} from '../api/transport'
import {signIn,signUp,testAccess,useValidation} from './formValidation'

type Props = {children: (login:string,account:string,logout:()=>void) => ReactNode}

export default function CloudAccess({children}:Props) {
  const [user,setUser] = useState<Identity | null>(null)
  const [busy,setBusy] = useState(true)
  const [register,setRegister] = useState(false)
  const [error,setError] = useState('')
  const form=useValidation(review?testAccess:register?signUp:signIn)

  useEffect(()=>{
    let current=true
    const reset=()=>{
      forgetAccount()
      setUser(null)
    }
    function expire() {
      reset()
      setError('Сеанс завершён. Войдите снова.')
    }
    async function check() {
      try {
        const next=await identity()
        if (!current) return
        if (next) selectAccount(next.account)
        else reset()
        setUser(next)
      } catch (e) {
        if (current) { reset(); setError(review ? messageFromError(e) : 'Не удалось проверить сеанс. Обновите страницу.') }
      } finally {
        if (current) setBusy(false)
      }
    }
    function resume() {
      if (document.visibilityState==='visible' && current) void check()
    }
    function leave() {
      document.documentElement.style.visibility='hidden'
      current=false
      reset()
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
  },[])

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const values=form.validate(event.currentTarget)
    if (!values) return
    setBusy(true)
    setError('')
    try {
      const next=await authenticate(values.login,'ticket' in values ? values.ticket : values.password,register)
      selectAccount(next.account)
      setUser(next)
    } catch (e) {setError(messageFromError(e))}
    finally {setBusy(false)}
  }
  async function logout() {
    try {
      await signOut()
      forgetAccount()
      location.replace(review?'/review':'/')
    } catch {setError('Не удалось выйти. Проверьте соединение и повторите попытку.')}
  }

  if (user) return <>{error && <p role="alert" className="notice error-notice">{error}</p>}{children(user.login,user.account,logout)}</>
  return <main className="access-page">
    <section className="access-box cloud-gate">
      <a className="brand" href="/" aria-label="Crona"><img src="/crona-logo.png" alt="Crona" /></a>
      <h1>{review?'Тестовый вход':register?'Регистрация':'Вход в Crona'}</h1>
      <p>{review?'Откройте отчёты «Кафе у парка». Используйте только тестовый пароль команды. Личный пароль здесь вводить нельзя.':register?'Придумайте логин и пароль. Сохраните их для следующего входа.':'Войдите, чтобы открыть свои компании и отчёты.'}</p>
      <form key={String(register)} onSubmit={submit} noValidate onInput={e=>{form.onInput(e);setError('')}}>
        <label>Логин<input required {...form.field('login')} autoCapitalize="none" spellCheck={false} autoComplete={review?'off':'username'} placeholder={review?'Логин от команды':'Например, cafe_park'} /></label>
        {form.feedback('login')}
        {register && <span className="form-help">От 3 до 40 символов. Латинские буквы, цифры, точка, дефис и подчёркивание.</span>}
        {review ? <label>Тестовый пароль<input required {...form.field('ticket')} type="password" maxLength={64}
          autoComplete="one-time-code" placeholder="demo-…"/></label>
          : <label>Пароль<input required {...form.field('password')} type="password"
          autoComplete={register?'new-password':'current-password'} placeholder="Не менее 12 символов"/></label>}
        {form.feedback(review?'ticket':'password')}
        {register && <label>Повторите пароль<input required {...form.field('repeat')} type="password" autoComplete="new-password"/></label>}
        {form.feedback('repeat')}
        {error && <p role="alert" className="notice error-notice">{error}</p>}
        <button type="submit" className="primary" disabled={busy}>{busy?'Подключение…':register?'Создать кабинет':'Войти'}</button>
      </form>
      <nav>{!review && <button type="button" className="switch-access" disabled={busy} onClick={()=>{setRegister(!register);setError('');form.reset()}}>
        {register?'Уже есть аккаунт':'Зарегистрироваться'}</button>}
        <a href="/">Открыть демо</a></nav>
    </section>
  </main>
}
