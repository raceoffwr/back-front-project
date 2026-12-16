const cloud = import.meta.env.MODE === 'cloud'
// Serve the interactive demo on plain HTTP, including bookmarked account links.
// Real credentials are only available over HTTPS or local loopback (SSH forwarding).
export const hosted = cloud && window.isSecureContext
export const review = cloud && location.pathname === '/review'
export const cabinet = review || (hosted && new URLSearchParams(location.search).get('account') === '1')
export const publicDemo = import.meta.env.MODE === 'public' || (cloud && !cabinet)
export const exampleId = 'c0ffee00-cafe-4000-8000-000000000001'
export const exampleDate = '2026-12-07'

export async function apiFetch(path:string, options:RequestInit = {}): Promise<Response> {
  if (cabinet) {
    const {cloudRequest} = await import('./cloud')
    return cloudRequest(path, options)
  }
  if (!publicDemo) return fetch(path, options)
  const {previewRequest} = await import('./preview')
  return previewRequest(path, options)
}
