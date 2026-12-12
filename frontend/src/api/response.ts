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

export async function parseResponse(response: Response): Promise<unknown> {
  if (response.status === 401) window.dispatchEvent(new Event('crona-expired'))
  if (!response.ok) {
    const raw = await response.text()
    let data: unknown = raw
    try { data = JSON.parse(raw) } catch { /* Бэкенд возвращает ошибки простым текстом. */ }
    throw new Error(serverMessage(data) || (typeof data === 'string' && data.trim()) || `Ошибка сервера (${response.status}).`)
  }
  return readJson(response)
}

export function messageFromError(error: unknown): string {
  if (error instanceof TypeError) return 'Не удалось связаться с сервером. Проверьте адрес бэкенда и туннель.'
  return error instanceof Error ? error.message : 'Произошла неизвестная ошибка.'
}
