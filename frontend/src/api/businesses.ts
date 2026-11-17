export type Business = {
  id: string
  name: string
  created_at: string
  updated_at: string
}

const endpoint = '/api/businesses'

function isBusiness(value: unknown): value is Business {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>
  return typeof item.id === 'string'
    && typeof item.name === 'string'
    && typeof item.created_at === 'string'
    && typeof item.updated_at === 'string'
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    throw new Error('Сервер вернул ответ не в формате JSON.')
  }
}

function serverMessage(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null
  const result = data as Record<string, unknown>
  if (typeof result.error === 'string') return result.error
  if (typeof result.message === 'string') return result.message
  return null
}

async function parseResponse(response: Response): Promise<unknown> {
  if (!response.ok) {
    const raw = await response.text()
    let data: unknown = raw
    try { data = JSON.parse(raw) } catch { /* Бэкенд возвращает ошибки простым текстом. */ }
    throw new Error(serverMessage(data) || (typeof data === 'string' && data.trim()) || `Ошибка сервера (${response.status}).`)
  }
  return readJson(response)
}

export async function getBusinesses(signal?: AbortSignal): Promise<Business[]> {
  const response = await fetch(endpoint, { signal })
  const data = await parseResponse(response)
  if (data === null) return []
  if (!Array.isArray(data) || !data.every(isBusiness)) {
    throw new Error('Сервер вернул список компаний в неожиданном формате.')
  }
  return data
}

export async function createBusiness(name: string): Promise<Business> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  const data = await parseResponse(response)
  if (!isBusiness(data)) {
    throw new Error('Сервер вернул компанию в неожиданном формате.')
  }
  return data
}
