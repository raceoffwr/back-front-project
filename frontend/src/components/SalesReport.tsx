import { useState } from 'react'
import type { Sales } from '../api/reports'
import { hourLabel } from './reportTime'

const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', minimumFractionDigits: 0, maximumFractionDigits: 2 })

export default function SalesReport({ data }: { data: Sales }) {
  const [metric, setMetric] = useState<'receipt_count' | 'revenue_kopecks'>('receipt_count')
  const max = Math.max(1, ...data.hourly.map(h => h[metric]))
  return <section aria-label="Продажи за день">
    <dl className="report-stats">
      <div><dt>Выручка за день</dt><dd>{rubles.format(data.revenue_kopecks / 100)}</dd></div>
      <div><dt>Количество чеков</dt><dd>{data.receipt_count.toLocaleString('ru-RU')}</dd></div>
      <div><dt>Пиковый час по чекам</dt><dd>{data.peak_hour === null ? '—' : `${hourLabel(data.peak_hour)}–${hourLabel(data.peak_hour + 1)}`}</dd></div>
    </dl>
    {data.receipt_count === 0 ? <p className="empty-state">За этот день чеков пока нет.</p> :
      <section className="report-box">
        <div className="report-box-title">
          <h2>Продажи по часам</h2>
          <div className="metric-switch" role="group" aria-label="Показатель графика">
            <button type="button" aria-pressed={metric === 'receipt_count'} onClick={() => setMetric('receipt_count')}>Чеки</button>
            <button type="button" aria-pressed={metric === 'revenue_kopecks'} onClick={() => setMetric('revenue_kopecks')}>Выручка</button>
          </div>
        </div>
        <div className="chart-frame" aria-hidden="true">
          <div className="chart-scale"><span>{metric === 'receipt_count' ? max : rubles.format(max / 100)}</span><span>0</span></div>
          <div className="sales-chart">
          {data.hourly.map(h => <div className="chart-column" key={h.hour} title={`${hourLabel(h.hour)} · ${h.receipt_count} чек. · ${rubles.format(h.revenue_kopecks / 100)}`}>
            <div className="bar-track"><span className={h[metric] === max ? 'bar highest' : 'bar'} style={{ height: `${h[metric] / max * 100}%` }} /></div>
            <span className="axis-label">{h.hour % 3 === 0 ? String(h.hour).padStart(2, '0') : ''}</span>
          </div>)}
          </div>
        </div>
        <details className="hour-details"><summary>Значения по часам</summary>
          <table className="report-table"><thead><tr><th>Начало часа</th><th>Чеки</th><th>Выручка</th></tr></thead>
            <tbody>{data.hourly.map(h => <tr key={h.hour}><th scope="row">{hourLabel(h.hour)}</th><td>{h.receipt_count}</td><td>{rubles.format(h.revenue_kopecks / 100)}</td></tr>)}</tbody>
          </table>
        </details>
      </section>}
  </section>
}
