import { env } from 'cloudflare:workers'
import { getChatGPTUser } from '../../../chatgpt-auth'
import { cloudAPI } from '../../../accounts.mjs'

export const dynamic = 'force-dynamic'

async function handle(request: Request) {
  try {
    return await cloudAPI(request, env.DB, await getChatGPTUser())
  } catch {
    return Response.json({error:'Не удалось обратиться к базе. Обновите страницу и проверьте историю загрузок.'},
      {status:503,headers:{'Cache-Control':'private, no-store'}})
  }
}
export {handle as GET, handle as POST}
