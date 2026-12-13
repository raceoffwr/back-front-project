import { apiFetch } from './transport'
import { parseResponse } from './response'

export const roleNames = {owner:'Владелец',editor:'Редактор',viewer:'Наблюдатель'} as const
export type BusinessRole = keyof typeof roleNames
export type Business = {
  role?: BusinessRole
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

export async function getBusinesses(signal?: AbortSignal): Promise<Business[]> {
  const response = await apiFetch(endpoint, { signal })
  const data = await parseResponse(response)
  if (data === null) return []
  if (!Array.isArray(data) || !data.every(isBusiness)) {
    throw new Error('Сервер вернул список компаний в неожиданном формате.')
  }
  return data
}

export async function createBusiness(name: string): Promise<Business> {
  const response = await apiFetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Crona-Request':'1' },
    body: JSON.stringify({ name }),
  })
  const data = await parseResponse(response)
  if (!isBusiness(data)) {
    throw new Error('Сервер вернул компанию в неожиданном формате.')
  }
  return data
}
