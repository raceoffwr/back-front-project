import { useState, type FormEvent } from 'react'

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
    const trimmedName = name.trim()
    if (!trimmedName) {
      setLocalError('Введите название компании.')
      return
    }
    setLocalError('')
    try {
      await onCreate(trimmedName)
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
        <p>Начните с названия: запись появится в реестре после сохранения на сервере.</p>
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
            maxLength={200}
            aria-invalid={Boolean(localError || error)}
            aria-describedby={localError || error ? 'form-error' : undefined}
            disabled={isSaving}
          />
          <button type="submit" disabled={isSaving}>
            {isSaving ? 'Сохраняем…' : 'Добавить'}
            {!isSaving && <span aria-hidden="true">↗</span>}
          </button>
        </div>
        {(localError || error) && <p className="form-error" id="form-error" role="alert">{localError || error}</p>}
      </form>
    </section>
  )
}
