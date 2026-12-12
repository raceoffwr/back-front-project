export const publicDemo = import.meta.env.MODE === 'public'
export const exampleId = 'c0ffee00-cafe-4000-8000-000000000001'
export const exampleDate = '2026-12-07'

export async function apiFetch(path:string, options:RequestInit = {}): Promise<Response> {
  if (!publicDemo) return fetch(path, options)
  const {previewRequest} = await import('./preview')
  return previewRequest(path, options)
}
