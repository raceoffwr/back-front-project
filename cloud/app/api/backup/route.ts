import { env } from 'cloudflare:workers'
import { backupAPI } from '../../backup.mjs'

export const dynamic = 'force-dynamic'

export async function POST(request:Request) {
  try {
    return await backupAPI(request,env.DB,env.BACKUPS)
  } catch {
    return Response.json({status:'failed'},{status:503,headers:{'Cache-Control':'no-store'}})
  }
}
