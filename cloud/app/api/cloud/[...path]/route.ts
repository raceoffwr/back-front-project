import { env } from 'cloudflare:workers'
import { dispatch } from '../../../auth.mjs'

export const dynamic = 'force-dynamic'

async function handle(request: Request) {
  try {
    return await dispatch(request, env.DB, request.headers.get('cf-connecting-ip') ?? 'shared','scrypt')
  } catch (error) {
    // Never log a request body, SQL arguments, account ID or session token.
    const type = error instanceof Error ? error.name : 'unknown'
    const stage = error instanceof Error && /scrypt/i.test(error.message) ? 'scrypt' : 'request'
    console.error('Crona API failure',stage,type)
    return Response.json({error:'Не удалось обратиться к базе. Обновите страницу и проверьте историю загрузок.'},
      {status:503,headers:{'Cache-Control':'private, no-store'}})
  }
}
export {handle as GET, handle as POST}
