import {useEffect, useState, type FormEvent} from 'react'
import {teamRequest} from '../api/cloud'
import {roleNames} from '../api/businesses'
import {messageFromError} from '../api/response'

type Grant = {id:string; name:string; revision:number; role:'viewer'|'editor'}
type Employee = Grant & {email:string; accepted_at:string|null}

function useTeamList<T extends Grant>(path:string) {
  const [rows,setRows] = useState<T[]>()
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [version,setVersion] = useState(0)
  const refresh = () => setVersion(n=>n+1)
  useEffect(()=>{
    const controller=new AbortController()
    teamRequest<T[]>(path,undefined,controller.signal).then(result=>{
      if (!controller.signal.aborted) {setRows(result); setError('')}
    }).catch(e=>{if (!controller.signal.aborted) setError(messageFromError(e))})
    return ()=>controller.abort()
  },[path,version])
  async function save(suffix:string, body:object) {
    setBusy(true)
    setError('')
    try {
      await teamRequest(path+suffix,body)
      refresh()
      return true
    } catch (e) {setError(messageFromError(e));return false}
    finally {setBusy(false)}
  }
  return {rows,save,busy,refresh,alert:error && <p role="alert" className="notice error-notice">{error}
    <button onClick={refresh}>Обновить</button></p>}
}

export function Invitations({onChange}:{onChange:()=>Promise<void>}) {
  const {rows,save,busy,alert,refresh}=useTeamList<Grant>('invitations')
  useEffect(()=>{
    const update=()=>{if (!document.hidden) refresh()}
    document.addEventListener('visibilitychange',update)
    const timer=setInterval(update,60000)
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',update)}
  },[])
  async function answer(row:Grant,action:'accept'|'decline') {
    if (await save('/'+row.id,{action,revision:row.revision})) await onChange()
  }
  if (!rows?.length && !alert) return null
  return <section className="report-box invites">
    <h2>Приглашения в компании</h2>
    {alert}
    {rows?.map(row=><div className="staff-row" key={row.id}>
      <div><strong>{row.name}</strong><p>{roleNames[row.role]} · {row.role==='viewer'?'Просмотр отчётов и исходных данных':'Просмотр и загрузка данных'}</p></div>
      <div className="company-actions">
        <button className="sign-out" disabled={busy} onClick={()=>answer(row,'decline')}>Отклонить</button>
        <button className="primary" disabled={busy} onClick={()=>answer(row,'accept')}>Принять</button>
      </div>
    </div>)}
  </section>
}

function RoleOptions() {
  return <><option value="viewer">Наблюдатель</option><option value="editor">Редактор</option></>
}

export default function Team({id}:{id:string}) {
  const {rows,save,alert,busy,refresh}=useTeamList<Employee>('businesses/'+id+'/team')
  const [notice,setNotice]=useState('')
  const [confirm,setConfirm]=useState('')
  async function invite(e:FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form=e.currentTarget
    const values=Object.fromEntries(new FormData(form))
    setNotice('')
    if (await save('',values)) {
      form.reset()
      setNotice('Приглашение создано. Попросите сотрудника войти в Crona с указанной почтой и принять его в кабинете.')
    }
  }
  async function change(row:Employee,role?:string) {
    setNotice('')
    if (await save('/'+row.id,{revision:row.revision,action:role?'role':'revoke',role})) {
      setNotice(role?'Роль изменена.':row.accepted_at?'Доступ закрыт.':'Приглашение отменено.')
      setConfirm('')
    }
  }
  return <div className="staff">
    <section className="report-box">
      <h2>Пригласить сотрудника</h2>
      <p>Укажите адрес аккаунта ChatGPT. Приглашение появится в личном кабинете Crona. Письмо на почту не отправляется.</p>
      <form className="staff-form" onSubmit={invite}>
        <label>Имя сотрудника<input name="name" required maxLength={100} placeholder="Анна Иванова"/></label>
        <label>Электронная почта<input type="email" name="email" required maxLength={254} placeholder="anna@example.com"/></label>
        <label>Роль<select name="role"><RoleOptions/></select></label>
        <button className="primary" disabled={busy}>Пригласить</button>
      </form>
      <p className="fineprint">Наблюдатель видит отчёты и исходные данные компании. Редактор также может загружать файлы. Только владелец управляет доступом.</p>
    </section>
    <section className="report-box">
      <div className="report-box-title"><h2>Сотрудники{rows && ' · '+rows.length}</h2><button className="sign-out" onClick={refresh}>Обновить</button></div>
      {alert}
      {notice && <p role="status" className="notice success">{notice}</p>}
      {!rows && !alert && <p>Загружаем список…</p>}
      {rows?.length===0 && <p>Здесь появятся сотрудники и отправленные приглашения.</p>}
      {rows?.map(row=><div className="staff-row" key={row.id}>
        <div><strong>{row.name}</strong><p>{row.email}</p><span className="role-label">{row.accepted_at?'Доступ открыт':'Ждёт ответа'}</span></div>
        {confirm===row.id ? <div className="company-actions">
          <button className="sign-out" onClick={()=>setConfirm('')}>Назад</button>
          <button disabled={busy} className="sign-out revoke" onClick={()=>change(row)}>Подтвердить</button>
        </div> : <div className="company-actions">
          <select aria-label={'Роль для '+row.name} value={row.role} disabled={busy} onChange={e=>change(row,e.target.value)}><RoleOptions/></select>
          <button className="sign-out revoke" disabled={busy} onClick={()=>setConfirm(row.id)}>{row.accepted_at?'Закрыть доступ':'Отменить приглашение'}</button>
        </div>}
      </div>)}
    </section>
  </div>
}
