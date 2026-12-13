import {roleNames, type Business} from '../api/businesses'

type BusinessCardProps = { business: Business; index: number }

function formatDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).format(date)
}

export default function BusinessCard({ business, index }: BusinessCardProps) {
  return (
    <article className="business-card">
      <div className="card-top">
        {business.role ? <strong className="role-label">{roleNames[business.role]}</strong>
          : <span className="card-number">{String(index + 1).padStart(2, '0')}</span>}
        <a className="report-link" href={`#businesses/${encodeURIComponent(business.id)}`} aria-label={`Открыть отчёты компании ${business.name}`}>Отчёты</a>
      </div>
      <h3>{business.name}</h3>
      <div className="card-bottom">
        <span>Добавлена {formatDate(business.created_at)}</span>
        <span className="card-id" title={business.id}>ID · {business.id.slice(0, 8)}</span>
      </div>
    </article>
  )
}
