import { useState } from 'react'
import type { Reports } from '../api/reports'
import { dayLabel, numberLabel, windowLabel } from './reportTime'
import { publicDemo, review } from '../api/transport'

type Day=Reports['pilot']['days'][number]
const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'})
const seconds=(value:number|null)=>value===null?'—':numberLabel(value)+' с'
const count=(n:number|null)=>n===null?'—':String(n)

function compare(before:Day,after:Day,hour:number,cutoff:string,excluded:boolean) {
  const a=before.hourly[hour],b=after.hourly[hour]
  let reason=''
  if(excluded)reason='Исключено вручную'
  else if(after.date>=cutoff)reason='День не завершён'
  else if(a.median_wait_seconds===null || b.median_wait_seconds===null)reason='Нет замеров ожидания'
  else if(a.wait_samples<3 || b.wait_samples<3)reason='Мало замеров'
  else if(!a.visitors || !b.visitors)reason='Проверьте поток гостей'
  else if(Math.abs(b.visitors-a.visitors)>0.2*a.visitors)reason='Разный поток гостей'
  else if(!a.cashier_hours || !b.cashier_hours)reason='Нужны смены в этот час'
  const delta=reason?null:b.median_wait_seconds!-a.median_wait_seconds!
  return {before,after,a,b,delta,reason}
}
type Pair=ReturnType<typeof compare>
function exportPairs(pairs:Pair[],hour:number,rate:number|null){
  const header=['Дата до','Дата после','Час по Москве','Чеки до','Чеки после','Входы до','Входы после','Замеры до','Замеры после',
    'Медиана до (с)','Медиана после (с)','Изменение (с)','Человеко-часы за день до','Человеко-часы за день после',
    'Ставка (руб./ч)','Разница за день (руб.)','Статус']
  const rows=pairs.map(({before,after,a,b,delta,reason})=>[before.date,after.date,windowLabel(hour),a.receipts,b.receipts,
    a.visitors,b.visitors,a.wait_samples,b.wait_samples,a.median_wait_seconds,b.median_wait_seconds,delta,
    before.cashier_hours||null,after.cashier_hours||null,rate,
    rate && delta!==null ? (after.cashier_hours-before.cashier_hours)*rate:null,reason||'Сопоставимо'])
  const csv=[header,...rows].map(row=>row.map(v=>typeof v==='number'?v.toFixed(2).replace(/\.00$/,'').replace('.',','):v??'').join(';')).join('\r\n')
  const link=document.createElement('a')
  link.download='Crona-pilot-'+pairs.at(-1)!.after.date+'-'+hour+'.csv'
  link.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}))
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}

export default function PilotReport({data,onImport}:{data:Reports['pilot'];onImport?:()=>void}){
  const [hour,setHour]=useState(12)
  const [price,setPrice]=useState('')
  const rate=/^\d{1,6}([.,]\d{1,2})?$/.test(price) && Number(price.replace(',','.'))>0?Number(price.replace(',','.')):null
  const [excluded,setExcluded]=useState<string[]>([])
  const days=data.days
  const cutoff=today.format(new Date())
  const pairs=days.slice(7).map((d,i)=>compare(days[i],d,hour,cutoff,excluded.includes(d.date)))
  const valid=pairs.filter(p=>p.delta!==null)
  const shorter=valid.filter(p=>p.delta!<0).length
  const difference=valid.reduce((sum,p)=>sum+p.after.cashier_hours-p.before.cashier_hours,0)
  const measured=pairs.filter(({a,b})=>a.receipts||b.receipts||a.visitors!==null||b.visitors!==null||a.wait_samples||b.wait_samples||a.cashier_hours||b.cashier_hours)
  if(!pairs.length) return <p>Выберите дату, для которой можно сравнить две недели.</p>
  return <section aria-label="Сравнение смен">
    <section className="report-box comparison">
      <div className="focus-head">
        <div><span className="eyebrow">Две недели до {dayLabel(data.date)} включительно</span>
          <h2>Как менялось ожидание в очереди</h2></div>
        <div className="cafe-fields">
          <label>Час по Москве<select value={hour} onChange={e=>setHour(Number(e.target.value))}>
            {days[0].hourly.map(h=><option value={h.hour} key={h.hour}>{windowLabel(h.hour)}</option>)}
          </select></label>
          <label>Ставка, ₽/час<input inputMode="decimal" placeholder="По желанию" value={price} onChange={e=>setPrice(e.target.value)}/></label>
        </div>
      </div>
      {price && !rate && <p role="alert">Укажите положительную ставку до 999 999,99 ₽.</p>}
      <p className="report-note">Сравниваем одинаковые дни недели. До — {dayLabel(days[0].date)}–{dayLabel(days.at(-8)!.date)}, после — {dayLabel(days[7].date)}–{dayLabel(data.date)}. В поле «Дата отчёта» выберите последний день второй недели.</p>
      <dl className="report-stats">
        <div><dt>Сопоставимых пар дней</dt><dd>{valid.length} <small>из {pairs.length}</small></dd></div>
        <div><dt>Ожидание сократилось</dt><dd>{valid.length?shorter+' из '+valid.length:'—'}</dd></div>
        <div><dt>{rate?'Разница в оплате кассиров':'Разница в часах на кассе'}</dt>
          <dd>{valid.length?(difference>0?'+':'')+numberLabel(difference*(rate??1))+(rate?' ₽':' ч'):'—'}</dd></div>
      </dl>
      <p className="report-note">{(publicDemo||review)&&<strong>Учебный пример. </strong>}Разница в часах и оплате считается за полные дни только в сопоставимых парах. Оценка по одной ставке не учитывает прочие расходы. По этим данным нельзя установить причину изменения очереди.</p>
      {measured.length>0?<div className="table-scroll" tabIndex={0} role="region" aria-label="Дни до и после">
        <table className="report-table pilot-table">
          <thead><tr><th>Даты</th><th>Входы</th><th>Чеки</th><th>Замеры</th><th>Медиана ожидания</th><th>Часы на кассе за день</th><th>Разница ожидания</th><th>Исключить</th></tr></thead>
          <tbody>{measured.map(({before,after,a,b,delta,reason})=><tr key={after.date}>
            <th scope="row">{dayLabel(before.date)} → {dayLabel(after.date)}</th>
            <td>{count(a.visitors)} → {count(b.visitors)}</td><td>{a.receipts} → {b.receipts}</td>
            <td>{a.wait_samples} → {b.wait_samples}</td>
            <td>{seconds(a.median_wait_seconds)} → {seconds(b.median_wait_seconds)}</td>
            <td>{before.cashier_hours?numberLabel(before.cashier_hours):'—'} → {after.cashier_hours?numberLabel(after.cashier_hours):'—'}</td>
            <td>{delta===null?reason:<strong className={delta>0?'wait-longer':''}>{delta>0?'+':''}{seconds(delta)}</strong>}</td>
            <td><input type="checkbox" aria-label={'Исключить пару за '+dayLabel(after.date)}
              checked={excluded.includes(after.date)} onChange={event=>setExcluded(event.target.checked
                ? [...excluded,after.date] : excluded.filter(date=>date!==after.date))}/></td>
          </tr>)}</tbody>
        </table>
      </div>:<p className="cafe-warning">За этот час нет наблюдений. Загрузите смены, входы и замеры ожидания или выберите другое время.</p>}
      <p className="fineprint">Показываем пары с данными хотя бы за один день. Для сравнения нужны завершённые дни, смены, минимум три замера за час в каждый день и ненулевой поток с разницей до 20% относительно первой недели. Исключите праздники и неполные смены. Выбор действует для всех часов, пока отчёт открыт.</p>
      {valid.length>0 && valid.length<3 && <p className="report-note">Сопоставимых дней пока мало. Продолжите замеры, прежде чем менять постоянный график.</p>}
      <div className="cafe-fields">
        <button className="sign-out" disabled={!measured.length || (!!price && !rate)} onClick={()=>exportPairs(pairs,hour,rate)}>Скачать сравнение CSV</button>
        {onImport && <button className="sign-out" onClick={onImport}>Загрузить наблюдения</button>}
        <a className="sign-out" href="/observations.html" target="_blank" rel="noopener">Открыть секундомер ↗</a>
      </div>
    </section>
    <details className="report-box explain">
      <summary>Как провести проверку без камер</summary>
      <p><a href="/observations.html" download>Скачать счётчик входов и секундомер для работы без интернета</a></p>
      <p>Неделю наблюдайте обычный график. На следующей неделе сдвиньте выход кассира и сравните тот же час. Отдельно запишите, не переместилась ли очередь к выдаче.</p>
      <p>В «Импорте данных» выберите «Обслуживание» и загрузите код наблюдения, время входа в очередь, начало и конец обслуживания. В «Счётчиках посетителей» укажите число входов за час. Можно считать вручную. Не указывайте имена.</p>
      <p>Здесь ожидание относится к часу входа в очередь, даже если обслуживание началось позже. Число чеков само по себе не показывает время ожидания.</p>
      <p><a download href="/cafe-service.csv">Пример замеров</a> · <a download href="/cafe-visitors.csv">Пример входов</a></p>
    </details>
  </section>
}
