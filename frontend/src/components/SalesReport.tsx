import { useState } from 'react'
import type { Sales } from '../api/reports'
import { hourLabel } from './reportTime'

const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', minimumFractionDigits: 0, maximumFractionDigits: 2 })
const calendar = new Intl.DateTimeFormat('ru-RU', {day:'numeric', month:'long', timeZone:'UTC'})
const moscow = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'})
const percent = new Intl.NumberFormat('ru-RU', {style:'percent',signDisplay:'exceptZero',maximumFractionDigits:1})
const money = (kopecks: number | null) => kopecks===null ? '—' : rubles.format(kopecks/100)
const dateLabel = (date:string) => calendar.format(new Date(date))
const peak = (hour:number | null) => hour===null ? '—' : `${hourLabel(hour)}–${hourLabel(hour+1)}`
type Day = NonNullable<Sales['previous_week']>

function Change({current, before, previous}: {current:number|null; before:number|null; previous:string}) {
  if (!before || current===null) return null
  const difference=(current-before)/before
  const label = difference===0 ? 'Без изменений' : Math.abs(difference)<0.0005
    ? (difference>0?'Рост':'Спад')+' < 0,1 %' : percent.format(difference)
  return <span className="sales-change">
    <strong className={difference>0?'gain':difference<0?'loss':''}>{label}</strong>
    <span>было {previous}</span>
  </span>
}

// A UTF-8 BOM, semicolons and decimal commas work with Russian-language Excel.
function downloadSales(day:Day, previous:Day|null) {
  const days=previous?[day,previous]:[day]
  const price=(kopecks:number)=>(kopecks/100).toFixed(2).replace('.',',')
  const rows=[
    ['Начало часа (МСК)',...days.flatMap(d=>[`Чеки ${d.date}`,`Выручка (руб.) ${d.date}`])],
    ...day.hourly.map(({hour})=>[hourLabel(hour),...days.flatMap(d=>[
      d.hourly[hour].receipt_count,price(d.hourly[hour].revenue_kopecks),
    ])]),
    ['Итого',...days.flatMap(d=>[d.receipt_count,price(d.revenue_kopecks)])],
  ]
  const file=new Blob(['\uFEFF',rows.map(row=>row.join(';')).join('\r\n')+'\r\n'],{type:'text/csv;charset=utf-8'})
  const url=URL.createObjectURL(file)
  const link=document.createElement('a')
  link.download=`Crona-${day.date}${previous?'-vs-'+previous.date:''}.csv`
  link.href=url
  link.click()
  window.setTimeout(()=>URL.revokeObjectURL(url),1000)
}

export default function SalesReport({ data, onPlan, onUpload }: { data: Sales; onPlan:()=>void; onUpload?:()=>void }) {
  const [metric, setMetric] = useState<'receipt_count' | 'revenue_kopecks'>('receipt_count')
  const [compare,setCompare] = useState(true)
  const completed = data.date < moscow.format(new Date())
  const available = !!data.receipt_count && completed && !!data.previous_week
  const prior = available && compare ? data.previous_week : null
  const max = Math.max(1,...data.hourly.map(h=>h[metric]),...(prior?.hourly.map(h=>h[metric])??[]))
  const value = (n:number) => metric==='receipt_count'?n.toLocaleString('ru-RU'):money(n)
  const selectedDate=dateLabel(data.date)
  const priorDate=prior?dateLabel(prior.date):''
  return <section aria-label="Продажи за день">
    <dl className="report-stats sales-stats">
      <div><dt>Выручка за день</dt><dd>{money(data.revenue_kopecks)}
        {prior && <Change current={data.revenue_kopecks} before={prior.revenue_kopecks} previous={money(prior.revenue_kopecks)}/>}
      </dd></div>
      <div><dt>Количество чеков</dt><dd>{data.receipt_count.toLocaleString('ru-RU')}
        {prior && <Change current={data.receipt_count} before={prior.receipt_count} previous={prior.receipt_count.toLocaleString('ru-RU')}/>}
      </dd></div>
      <div><dt>Средний чек</dt><dd>{money(data.average_receipt_kopecks)}
        {prior && <Change current={data.average_receipt_kopecks} before={prior.average_receipt_kopecks} previous={money(prior.average_receipt_kopecks)}/>}
      </dd></div>
      <div><dt>Пик по чекам</dt><dd>{peak(data.peak_hour)}
        {prior && <span className="sales-change">неделю назад <span>{peak(prior.peak_hour)}</span></span>}
      </dd></div>
    </dl>
    <div className="cafe-cta">
      {data.peak_hour !== null && data.receipt_count>0 ? <>
        <div><h2>Когда открыть ещё одну кассу?</h2>
          <p>Пик с {hourLabel(data.peak_hour)} до {hourLabel(data.peak_hour+1)}. Чеков за час — <strong>{data.hourly[data.peak_hour].receipt_count}</strong>. Сверьте прогноз с выходами кассиров.</p></div>
        <button className="primary" onClick={onPlan}>Проверить график →</button>
      </> : <>
        <div><h2>Спланируйте смену в кафе</h2><p>Понадобятся чеки, история выходов кассиров и график на выбранный день. Камеры не нужны.</p></div>
        {onUpload && <button className="primary" onClick={onUpload}>Загрузить два файла</button>}
        <button className="sign-out" onClick={onPlan}>Посмотреть прогноз</button>
      </>}
    </div>
    {data.receipt_count === 0 ? <p className="empty-state">За этот день чеков пока нет.</p> :
      <section className="report-box">
        <div className="report-box-title">
          <h2>Продажи по часам</h2>
          <div className="metric-switch" role="group" aria-label="Показатель графика">
            <button type="button" aria-pressed={metric==='receipt_count'} onClick={()=>setMetric('receipt_count')}>Чеки</button>
            <button type="button" aria-pressed={metric==='revenue_kopecks'} onClick={()=>setMetric('revenue_kopecks')}>Выручка</button>
          </div>
        </div>
        <div className="sales-options">
          <div className="sales-legend">
            <span>{selectedDate}</span>
            {prior && <span>{priorDate}</span>}
          </div>
          {available ? <label className="report-filter"><input type="checkbox" checked={compare} onChange={e=>setCompare(e.target.checked)}/> Сравнить с прошлой неделей</label>
            : <span>{completed?'За этот день прошлой недели нет чеков.':'Сравнение появится после завершения дня.'}</span>}
        </div>
        <div className="chart-frame" aria-hidden="true">
          <div className="chart-scale"><span>{value(max)}</span><span>0</span></div>
          <div className="sales-chart">
            {data.hourly.map(h => {
              const old=prior?.hourly[h.hour]
              const title=`${hourLabel(h.hour)} · ${selectedDate} — ${value(h[metric])}`+(old?` · ${priorDate} — ${value(old[metric])}`:'')
              return <div className="chart-column" key={h.hour} title={title}>
                <div className="bar-track">
                  <span className="bar" style={{height:`${h[metric]/max*100}%`}}/>
                  {old && <span className="bar previous" style={{height:`${old[metric]/max*100}%`}}/>}
                </div>
                <span className="axis-label">{h.hour%3===0?String(h.hour).padStart(2,'0'):''}</span>
              </div>
            })}
          </div>
        </div>
        <div className="sales-actions">
          <button type="button" className="sign-out" onClick={()=>downloadSales(data,prior)}>Скачать CSV для Excel</button>
          <details className="hour-details"><summary>Значения по часам</summary>
            <div className="table-scroll" tabIndex={0} role="region" aria-label="Продажи по часам">
              <table className="report-table"><thead><tr>
                <th scope="col">Начало часа</th>
                {prior ? <><th scope="col">Чеки · {selectedDate}</th><th scope="col">Выручка · {selectedDate}</th>
                  <th scope="col">Чеки · {priorDate}</th><th scope="col">Выручка · {priorDate}</th></>
                  : <><th scope="col">Чеки</th><th scope="col">Выручка</th></>}
              </tr></thead>
              <tbody>{data.hourly.map(h => <tr key={h.hour}><th scope="row">{hourLabel(h.hour)}</th>
                <td>{h.receipt_count}</td><td>{money(h.revenue_kopecks)}</td>
                {prior && <><td>{prior.hourly[h.hour].receipt_count}</td><td>{money(prior.hourly[h.hour].revenue_kopecks)}</td></>}
              </tr>)}</tbody></table>
            </div>
          </details>
        </div>
      </section>}
  </section>
}
