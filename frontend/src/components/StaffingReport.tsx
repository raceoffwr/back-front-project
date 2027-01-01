import { useState } from 'react'
import type { Staffing } from '../api/reports'
import { hourLabel, localClock } from './reportTime'

import { PlanFocus } from './PlanFocus'

export default function StaffingReport({ data, onPilot, onUpload }: { data: Staffing; onPilot:()=>void; onUpload?:()=>void }) {
  const [shortagesOnly, setShortagesOnly] = useState(false)
  const known = data.hourly.filter(h => h.recommended_cashiers !== null)
  const hasCoverage = known.some(h=>h.scheduled_hours>0)
  const shortages = known.filter(h => h.scheduled_hours>0 && h.additional_cashiers !== null && h.additional_cashiers > 0)
  const rows = shortagesOnly ? shortages : data.hourly
  return <section aria-label="Рекомендации по сменам">
    <PlanFocus data={data} onUpload={onUpload}/>
    <dl className="report-stats">
      <div><dt>Часов с рекомендацией</dt><dd>{known.length} <small>из 24</small></dd></div>
      <div><dt>Часов для усиления</dt><dd>{hasCoverage ? shortages.length : '—'}</dd></div>
      <div><dt>Максимальная нехватка</dt><dd>{hasCoverage ? `${Math.max(0, ...shortages.map(h => h.additional_cashiers ?? 0))} чел.` : '—'}</dd></div>
    </dl>
    {known.length < 24 && <p className="report-note">Для расчёта нужны чеки и смены минимум за две прошлые даты с тем же днём недели. Прочерк означает, что для этого часа пока недостаточно истории.</p>}
    <section className="report-box">
      <div className="report-box-title"><h2>План по часам</h2>
        <label className="report-filter"><input type="checkbox" checked={shortagesOnly} onChange={event => setShortagesOnly(event.target.checked)} /> Только часы для усиления</label>
      </div>
      {rows.length === 0 ? <p role="status">{hasCoverage ? 'В часах с загруженными сменами усиление не найдено.' : known.length ? 'Нет смен в часах с рассчитанной рекомендацией.' : 'Пока нет часов с рассчитанной рекомендацией.'}</p> :
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Почасовой план кассиров">
          <table className="report-table staffing-table"><thead><tr>
            <th>Час</th><th>Прогноз чеков</th><th>Нужно кассиров</th><th>Минимум по графику</th><th>Усиление</th>
          </tr></thead><tbody>
            {rows.map(h => <tr key={h.hour}>
              <th scope="row">{hourLabel(h.hour)} {h.is_peak && <span className="peak-label">Пик</span>}</th>
              <td>{h.planning_receipts ?? '—'}</td><td>{h.recommended_cashiers ?? '—'}</td><td>{h.scheduled_min_cashiers}</td>
              <td>{!h.scheduled_hours ? (h.recommended_cashiers!==null ? 'Нет смен':'—') : h.reinforcement_intervals?.length ? <details className="shift-detail">
                <summary>До +{h.additional_cashiers} чел.</summary>
                <ul>{h.reinforcement_intervals.map(interval =>
                  <li key={interval.starts_at}>{localClock(interval.starts_at)}–{localClock(interval.ends_at)} · +{interval.additional_cashiers} чел.</li>
                )}</ul>
              </details> : h.additional_cashiers === null ? '—' : '0'}</td>
            </tr>)}
          </tbody></table>
        </div>}
    </section>
    <div className="cafe-cta"><div><h2>Стали ли гости ждать меньше?</h2><p>Сравните замеры ожидания и время работы кассиров за две недели.</p></div>
      <button className="primary" onClick={onPilot}>Сравнить недели →</button></div>
  </section>
}
