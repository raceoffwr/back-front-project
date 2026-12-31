import type { Tab } from './CompanyDashboard'
import PilotReport from './PilotReport'
import type { ReactNode } from 'react'
import type { Reports, Report } from '../api/reports'
import { hourLabel } from './reportTime'
import SalesReport from './SalesReport'
import StaffingReport from './StaffingReport'

const money = (n: number | null) => n === null ? '—' :
  (n / 100).toLocaleString('ru-RU', {style:'currency',currency:'RUB',minimumFractionDigits:0,maximumFractionDigits:2})
const decimal = (n: number | null) => n === null ? '—' : n.toLocaleString('ru-RU',{maximumFractionDigits:2})
const duration = (s: number | null) => s===null ? '—' : Math.round(s)<60 ? Math.round(s)+' с' :
  Math.floor(Math.round(s)/60)+' мин '+(Math.round(s)%60||'')+(Math.round(s)%60?' с':'')
const units = {g:'г',ml:'мл',pcs:'шт.'}
const levels = {high:'Выше нормы',low:'Ниже нормы',insufficient_history:'Мало истории',normal:'В пределах нормы'}

function Stats({values}:{values:[string,ReactNode][]}) {
  return <dl className="report-stats">{values.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
}
export function Table({title,columns,rows}:{title:string;columns:string[];rows:ReactNode[][]}) {
  return <div className="table-scroll" tabIndex={0} role="region" aria-label={title}>
    <table className="report-table facts"><thead><tr>{columns.map(c=><th key={c} scope="col">{c}</th>)}</tr></thead>
      <tbody>{rows.map((row,i)=><tr key={i}><th scope="row">{row[0]}</th>
        {row.slice(1).map((cell,j)=><td key={j}>{cell}</td>)}</tr>)}</tbody>
    </table>
  </div>
}
function Box({title,children}:{title:string;children:ReactNode}) {
  return <section className="report-box"><div className="report-box-title"><h2>{title}</h2></div>{children}</section>
}
function Operations({data:d}:{data:Reports['operations']}) {
  const active = d.hourly.filter(h=>h.visitors!==null || h.services || h.receipts)
  if (!active.length) return <p className="empty-state">Загрузите входы посетителей, чеки или события обслуживания за этот день.</p>
  return <>
    <Stats values={[['Посетители по счётчикам',d.visitors??'—'],['Среднее ожидание',duration(d.mean_wait_seconds)],['Среднее обслуживание',duration(d.mean_service_seconds)]]}/>
    <p className="report-note">Часов с наблюдениями — {d.visitor_hours} из 24. Заказов с замером ожидания — {d.wait_samples} из {d.services}. Дольше {duration(d.service_target_seconds)} обслуживали {d.over_target}.</p>
    {!!d.findings.length && <aside className="findings"><h2>На что обратить внимание</h2>
      {d.findings.map(f=><div key={f.hour+f.code}><strong>{hourLabel(f.hour)}</strong><span>{f.action}</span></div>)}</aside>}
    <Box title="Гости и заказы по часам">
      <Table title="Обслуживание" columns={['Час','Входы','Чеки','Чеки на 100 входов','Заказы','Ожидание','Обслуживание','90-й процентиль','Дольше цели']}
        rows={active.map(h=>[<>{hourLabel(h.hour)} {d.visitor_peak_hours.includes(h.hour)&&<span className="peak-label">Пик</span>}</>,h.visitors??'—',h.receipts,decimal(h.receipts_per_100_visitors),h.services,duration(h.mean_wait_seconds),duration(h.mean_service_seconds),duration(h.p90_service_seconds),h.over_target])}/>
      <p className="fineprint">Прочерк означает отсутствие данных. Чек и вход одного гостя могут попадать в разные часы. 90% заказов обслужили за время в предпоследней колонке или быстрее.</p>
    </Box>
  </>
}

function Purchasing({data:d}:{data:Reports['purchasing']}) {
  const orders = d.ingredients.filter(i=>i.packs>0)
  return <>
    <Stats values={[['Дней в прогнозе',d.history_dates.length+' из 8'],['Позиций к закупке',d.status==='insufficient_history'?'—':orders.length],['Стоимость закупки',money(d.total_cost_kopecks)]]}/>
    {d.status==='insufficient_history' && <p className="empty-state">Для плана нужны чеки с составом хотя бы за два предыдущих таких же дня недели.</p>}
    {!!d.incomplete_dates.length && <p className="report-note">Исключены дни с неполным составом чеков — {d.incomplete_dates.join(', ')}.</p>}
    {d.status==='partial' && <aside className="findings" role="status"><h2>Предварительный расчёт</h2>
      <p>Перед заказом проверьте недостающие данные. Количество рассчитано по доступным рецептам.</p>
      {!!d.missing_recipes.length && <p>Нет рецепта для {d.missing_recipes.join(', ')}</p>}
      {!!d.missing_stock.length && <p>Нет остатков для {d.missing_stock.join(', ')}</p>}
      {!!d.unit_conflicts.length && <p>Разные единицы измерения у {d.unit_conflicts.join(', ')}</p>}
    </aside>}
    {d.status==='ready' && d.total_cost_kopecks===null && <p className="report-note">Для расчёта стоимости нужны цены всех заказываемых упаковок.</p>}
    {!!d.ingredients.length && <Box title="Что закупить">
      <Table title="Потребность в ингредиентах" columns={['Ингредиент','Расход','Остаток','Резерв','Дефицит','Упаковка','Купить','Сумма']}
        rows={[...orders,...d.ingredients.filter(i=>!i.packs)].map(i=>[i.name,decimal(i.required)+' '+units[i.unit],i.on_hand,i.reserve,i.deficit,decimal(i.pack_size)+' '+units[i.unit],i.packs?<strong className="order">{i.packs} уп.</strong>:'Хватает',money(i.cost_kopecks)])}/>
    </Box>}
    {!!d.products.length && <Box title="Прогноз спроса">
      <Table title="Прогноз по блюдам" columns={['Блюдо','Порции','Метод','Средняя ошибка, порций']}
        rows={d.products.map(p=>[p.name,p.portions,p.model==='mean'?'Среднее':'Линейный тренд',decimal(p.validation_mae_portions)])}/>
      <p className="fineprint">Даты расчёта — {d.history_dates.join(', ')}. При короткой истории ошибка неизвестна. План требует проверки менеджером.</p>
    </Box>}
  </>
}

export default function Analytics({report, open, mayImport}:{report:Report;open:(tab:Tab)=>void;mayImport:boolean}) {
  switch(report.tab) {
    case 'sales': return <SalesReport data={report.data} onPlan={()=>open('staffing')} onUpload={mayImport?()=>open('cafe'):undefined}/>
    case 'staffing': return <StaffingReport data={report.data} onPilot={()=>open('pilot')} onUpload={mayImport?()=>open('cafe'):undefined}/>
    case 'pilot': return <PilotReport data={report.data} onImport={mayImport?()=>open('imports'):undefined}/>
    case 'purchasing': return <Purchasing data={report.data}/>
    case 'operations': return <Operations data={report.data}/>
    case 'menu': {
      const d=report.data
      return <Box title="Популярные позиции">
        <p className="report-note">Чеков с составом — {d.receipts_with_items} из {d.receipt_count}. Показаны до десяти самых продаваемых позиций.</p>
        {d.dishes.length ? <ol className="menu-list">{d.dishes.map(item=><li key={item.product_id}>
          <div><strong>{item.name}</strong><span>{item.units_sold} порц. · {item.receipt_count} чек.</span></div>
          <meter value={item.units_sold} min={0} max={d.dishes[0].units_sold} aria-label={item.name}/>
        </li>)}</ol> : <p>За день нет чеков с составом блюд.</p>}
      </Box>
    }
    case 'workload': {
      const active=report.data.hourly.filter(h=>h.receipt_count||h.cashier_count)
      return <Box title="Нагрузка на кассиров">
        {active.length ? <Table title="Нагрузка" columns={['Час','Чеки','Кассиры','Человеко-часы','На кассира','На человеко-час']}
          rows={active.map(h=>[hourLabel(h.hour),h.receipt_count,h.cashier_count,decimal(h.cashier_hours),decimal(h.receipts_per_cashier),decimal(h.receipts_per_cashier_hour)])}/> : <p>За этот день нет чеков и смен.</p>}
        <p className="fineprint">Учитываются фактически отработанные интервалы. Без смены нагрузку рассчитать нельзя.</p>
      </Box>
    }
    case 'metrics': return <Box title="Показатели систем">
      {report.data.metrics.length ? <Table title="Отклонения" columns={['Показатель','Источник','Замеры','Мин.','Макс.','Среднее','Обычно','Оценка']}
        rows={report.data.metrics.map(m=>[m.metric+' · '+m.unit,m.source_id,m.samples,decimal(m.min),decimal(m.max),decimal(m.mean),decimal(m.baseline_mean),
          <span className={'level '+m.anomaly}>{levels[m.anomaly]}</span>])}/> : <p>Нет замеров. Добавьте их в разделе «Импорт».</p>}
      <p className="fineprint">Сравнение с дневными средними за последние 28 дней. Для оценки нужны замеры минимум за 7 дней.</p>
    </Box>
  }
}
