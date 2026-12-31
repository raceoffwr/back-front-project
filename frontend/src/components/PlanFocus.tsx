import { useState } from 'react'
import type { Staffing } from '../api/reports'
import { hourLabel } from './reportTime'

const clock=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
export function localClock(instant:string){
  const full=clock.format(new Date(instant))
  const fraction=instant.match(/\.(\d+)/)?.[1]
  return fraction ? full+','+fraction : full.replace(/:00$/,'')
}
export const numberLabel=(value:number)=>value.toLocaleString('ru-RU',{maximumFractionDigits:2})
export const dayLabel=(date:string)=>new Date(date).toLocaleDateString('ru-RU',{timeZone:'UTC',day:'2-digit',month:'2-digit'})
export const windowLabel=(hour:number)=>hourLabel(hour)+'–'+hourLabel(hour+1)

// The same hourly forecast is used throughout the hour. Only the staffing
// changes at a shift boundary. Limit the scenario, never the source forecast.
export function PlanFocus({data,onUpload}:{data:Staffing; onUpload?:()=>void}){
  const [hour,setHour]=useState(()=>data.hourly.find(h=>h.is_peak)?.hour ??
    data.hourly.find(h=>h.recommended_cashiers!==null)?.hour ?? 12)
  const [limit,setLimit]=useState('')
  const [price,setPrice]=useState('')
  const h=data.hourly[hour]
  const required=h.recommended_cashiers
  const baseline=data.baseline_receipts_per_cashier_hour
  const capacity=/^[1-9]\d{0,2}$/.test(limit)?Number(limit):null
  const wage=price && /^\d{1,6}([.,]\d{1,2})?$/.test(price)?Number(price.replace(',','.')):null
  const invalid=(!!limit && !capacity) || (!!price && (wage===null || wage<=0))
  const target=required===null?null:Math.min(capacity??required,required)
  const intervals=(h.reinforcement_intervals??[]).map(span=>{
    const current=required!-span.additional_cashiers
    const extra=Math.max(0,target!-current)
    const duration=(Date.parse(span.ends_at)-Date.parse(span.starts_at))/60000
    return {...span,current,extra,duration}
  })
  const minutes=intervals.reduce((sum,i)=>sum+i.duration*i.extra,0)
  const samples=h.samples??[]
  const sorted=samples.map(s=>s.receipts).sort((a,b)=>a-b)
  const hasPlan=data.has_schedule && h.scheduled_hours>0
  return <section className="plan-focus report-box" aria-label="Разбор часа">
    <div className="focus-head">
      <div><span className="eyebrow">{h.is_peak?'Пик по прогнозу':'Расчёт на час'}</span>
        <h2>{required===null?'Нужно больше данных': 'Кассиров по расчёту — '+required}</h2></div>
      <label>Час по Москве<select value={hour} onChange={e=>setHour(Number(e.target.value))}>
        {data.hourly.map(row=><option key={row.hour} value={row.hour}>{windowLabel(row.hour)}{row.is_peak?' · пик':''}</option>)}
      </select></label>
    </div>
    <div className="focus-numbers">
      <div>Чеки по прогнозу<strong>{h.planning_receipts??'—'}</strong></div>
      <div>Пробито чеков за час<strong>{h.recorded_receipts}</strong></div>
      <div>Обычно чеков на человеко-час<strong>{baseline===null?'—':numberLabel(baseline)}</strong></div>
    </div>
    {required===null ? <div className="cafe-warning">
      <strong>Наблюдения за этот час — {h.observed_days} из 4 дней. Для оценки нагрузки подходят {data.baseline_days} из 4.</strong>
      <p>Нужны хотя бы две сопоставимые даты с продажами и сменами. Проверьте дни {data.history_dates.map(dayLabel).join(', ')}. Если кафе только открылось, накопите историю. Камера её не заменит.</p>
      {onUpload && <button className="sign-out" onClick={onUpload}>Подготовить два файла</button>}
    </div> : <>
      {!hasPlan ? <div className="cafe-warning">
        <strong>{data.has_schedule?'В этом часу нет смен. Уточните часы работы кафе.':'Нет графика на выбранную дату.'}</strong>
        <p>Потребность рассчитана по истории. Сколько человек добавить, станет понятно после загрузки графика.</p>
        {onUpload && <button className="sign-out" onClick={onUpload}>Добавить данные</button>}
      </div> :
      <div className="focus-split">
        <div className="focus-windows" aria-live="polite">
          <h3>Когда нужна помощь</h3>
          {!intervals.length && <p>По графику кассиров хватает весь час.</p>}
          {intervals.map(i=><div key={i.starts_at}>
            <strong>{localClock(i.starts_at)}–{localClock(i.ends_at)}</strong>
            <span>На кассе — {i.current}</span>
            <b>{invalid?'—':i.extra?'Добавить '+i.extra:'Без усиления'}</b>
          </div>)}
          {!invalid && capacity!==null && capacity<required && <p className="cafe-warning">Доступно касс — {capacity}, по расчёту нужно {required}. Даже при полной загрузке не хватает рабочих мест — {required-capacity}. Проверьте возможность открыть резервную кассу.</p>}
        </div>
        <div className="scenario">
          <h3>Вариант для вашего кафе</h3>
          <div className="cafe-fields">
            <label>Доступно касс<input inputMode="numeric" value={limit} placeholder="Без лимита" onChange={e=>setLimit(e.target.value)}/></label>
            <label>Ставка, ₽/час<input inputMode="decimal" value={price} placeholder="По желанию" onChange={e=>setPrice(e.target.value)}/></label>
          </div>
          {invalid?<p role="alert">Укажите от 1 до 999 касс и положительную ставку до 999 999,99 ₽ либо оставьте поля пустыми.</p>:
            <p aria-live="polite">Дополнительно за час — <strong>{numberLabel(minutes)} чел.-мин</strong>{wage!==null && <> · <strong>{numberLabel(minutes*wage/60)} ₽</strong> при почасовой оплате</>}</p>}
        </div>
      </div>}
      <details className="explain"><summary>Как получился прогноз</summary>
        <p>{samples.map(s=>dayLabel(s.date)+' — '+s.receipts).join(' · ')}. Это число чеков за тот же час в такие же дни недели.</p>
        <p>По возрастанию — {sorted.join(', ')}. Берём значение на позиции {Math.ceil(sorted.length*0.75)} из {sorted.length} (75-й процентиль).
          Делим {h.planning_receipts} на обычную нагрузку {numberLabel(baseline!)} и округляем вверх. Минимум — один кассир.</p>
        <p>Обычная нагрузка — медиана числа чеков на человеко-час за часы без перерывов в работе кассы. Чеки за выбранную дату в прогноз не входят. Ноль пробитых чеков также возможен до загрузки продаж. Внутри часа прогноз один, меняется только график. Время ожидания измеряется отдельно.</p>
      </details>
    </>}
  </section>
}
