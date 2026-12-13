const roleOK = role => role==='viewer' || role==='editor'
const revisionOK = value => Number.isSafeInteger(value) && value>0
const normalize = login => login.trim().toLowerCase()

// Only the signed-in user can accept a pending invitation, and only the
// owner can change a grant. Every write repeats the authorization check.
export async function teamAPI({path,method,request,db,principal,owner,now,json,fail,invalid,missing,readText}) {
  const match = /^(?:invitations|businesses\/([a-f0-9-]{36})\/team)(?:\/([a-f0-9-]{36}))?$/.exec(path)
  if (!match) return missing()
  const [,business,id] = match
  const login = normalize(principal.login)
  const stale = () => fail(409,'Доступ уже изменён. Обновите список.')
  const read = async () => {
    const body = await readText(request,2048)
    try { return JSON.parse(body.text) } catch { return null }
  }
  if (!business) {
    if (method==='GET' && !id) {
      const result = await db.prepare(`SELECT t.id,t.role,t.revision,t.invited_at,b.name
        FROM crona_team t JOIN crona_businesses b ON b.id=t.business_id
        WHERE t.account_id IS NULL AND t.email=? AND b.account_id<>?
        ORDER BY t.invited_at DESC`).bind(login,owner).all()
      return json(result.results)
    }
    if (method!=='POST' || !id) return missing()
    const input=await read()
    if (!revisionOK(input?.revision)) return invalid()
    const where = 'WHERE id=? AND email=? AND account_id IS NULL AND revision=?'
    let result
    if (input.action==='decline') {
      result = await db.prepare('DELETE FROM crona_team '+where).bind(id,login,input.revision).run()
    } else if (input.action==='accept') {
      result = await db.prepare(`UPDATE OR IGNORE crona_team SET account_id=?,accepted_at=?,revision=revision+1
        ${where} AND business_id IN (SELECT id FROM crona_businesses WHERE account_id<>?)`)
        .bind(owner,now,id,login,input.revision,owner).run()
    } else return invalid()
    return result.meta.changes ? json({ok:true}) : stale()
  }

  const owned = await db.prepare('SELECT id FROM crona_businesses WHERE id=? AND account_id=?')
    .bind(business,owner).first()
  if (!owned) return missing()
  if (method==='GET' && !id) {
    const result = await db.prepare(`SELECT t.id,t.name,t.email AS login,t.role,t.invited_at,t.accepted_at,t.revision
      FROM crona_team t JOIN crona_businesses b ON b.id=t.business_id
      WHERE b.id=? AND b.account_id=? ORDER BY t.accepted_at IS NOT NULL,t.invited_at DESC`)
      .bind(business,owner).all()
    return json(result.results)
  }
  if (method!=='POST') return missing()
  const input = await read()
  if (!id) {
    const name=typeof input?.name==='string'?input.name.trim():''
    const target=typeof input?.login==='string'?normalize(input.login):''
    if (!name || name.length>100 || /[\x00-\x1f\x7f]/.test(name) ||
        !/^[a-z0-9][a-z0-9._-]{2,39}$/.test(target) || !roleOK(input.role)) return invalid()
    if (target===login) return fail(400,'Вы уже владелец этой компании.')
    const recipient=await db.prepare('SELECT account_id FROM crona_credentials WHERE login=?').bind(target).first()
    if (!recipient) return fail(400,'Такого логина нет. Попросите сотрудника зарегистрироваться в Crona.')
    const result = await db.prepare(`INSERT INTO crona_team(id,business_id,name,email,role,invited_at)
       SELECT ?,id,?,?,?,? FROM crona_businesses b WHERE id=? AND account_id=?
       AND (SELECT count(*) FROM crona_team WHERE business_id=b.id)<100
       ON CONFLICT(business_id,email) DO NOTHING`).bind(crypto.randomUUID(),name,target,input.role,now,business,owner).run()
    if (!result.meta.changes) return fail(409,'Этот логин уже добавлен или достигнут лимит в 100 сотрудников.')
    return json({ok:true},201)
  }
  if (!revisionOK(input?.revision)) return invalid()
  const where = `WHERE id=? AND business_id=? AND revision=?
    AND EXISTS (SELECT 1 FROM crona_businesses WHERE id=? AND account_id=?)`
  const args=[id,business,input.revision,business,owner]
  let result
  if (input.action==='revoke') {
    result=await db.prepare('DELETE FROM crona_team '+where).bind(...args).run()
  } else if (input.action==='role' && roleOK(input.role)) {
    result=await db.prepare('UPDATE crona_team SET role=?,revision=revision+1 '+where)
      .bind(input.role,...args).run()
  } else return invalid()
  return result.meta.changes ? json({ok:true}) : stale()
}
