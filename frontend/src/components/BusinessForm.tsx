import { useState, type FormEvent } from 'react'
import {companyName} from './formValidation'

type BusinessFormProps = {
  onCreate: (name: string) => Promise<void>
  isSaving: boolean
  error: string | null
}

export default function BusinessForm({ onCreate, isSaving, error }: BusinessFormProps) {
  const [name, setName] = useState('')
  const [localError, setLocalError] = useState('')

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const checked=companyName.safeParse(name)
    if (!checked.success) {
      setLocalError(checked.error.issues[0].message)
      event.currentTarget.querySelector('input')?.focus()
      return
    }
    setLocalError('')
    try {
      await onCreate(checked.data)
      setName('')
    } catch {
      // Ошибку запроса показывает App; введённое название остаётся в поле.
    }
  }

  return (
    <section className="create-panel" aria-labelledby="create-title">
      <div className="panel-heading">
        <span className="eyebrow">НОВАЯ ЗАПИСЬ</span>
        <h2 id="create-title">Добавить компанию</h2>
        <p>Введите название, чтобы завести отдельные отчёты компании.</p>
      </div>
      <form onSubmit={handleSubmit} noValidate>
        <label htmlFor="business-name">Название компании</label>
        <div className="form-row">
          <input
            id="business-name"
            type="text"
            value={name}
            onChange={(event) => { setName(event.target.value); setLocalError('') }}
            placeholder="Например, Кофейня на Бауманской"
            autoComplete="organization"
            aria-invalid={Boolean(localError || error)}
            aria-describedby={localError || error ? 'form-error' : undefined}
            disabled={isSaving}
          />
          <button type="submit" disabled={isSaving}>
            {isSaving ? 'Сохраняем…' : 'Добавить'}

          </button>
        </div>
        {(localError || error) && <p className="form-error" id="form-error" role="alert">{localError || error}</p>}
      </form>
    </section>
  )
}
