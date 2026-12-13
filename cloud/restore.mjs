// Offline restore only. Never opens a live binding or overwrites a file.
import {DatabaseSync} from 'node:sqlite'
import {readFileSync, writeFileSync, readdirSync, unlinkSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {checksum} from './app/backup.mjs'

const tables=['crona_accounts','crona_businesses','crona_team','crona_imports']
export async function restore(read, day, destination, expectedDigest) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !/^[0-9a-f]{64}$/.test(expectedDigest)) throw Error('Specify day and SHA-256')
  const manifest=await read('crona-v1/index/'+day+'.json')
  if (await checksum(manifest)!==expectedDigest) throw Error('Wrong manifest digest')
  const state=JSON.parse(manifest)
  if (state.format!==1 || !state.finished || state.written!==state.parts) throw Error('Incomplete snapshot')
  async function verified({key,sha256}) {
    if (!key.startsWith('crona-v1/'+day+'/') || key.includes('..')) throw Error('Invalid archive path')
    const text=await read(key)
    if (await checksum(text)!==sha256) throw Error('Damaged archive file')
    return JSON.parse(text)
  }
  const data=await verified(state.root)
  writeFileSync(destination,'',{flag:'wx',mode:0o600})
  let db
  try {
    db=new DatabaseSync(destination)
    db.exec('PRAGMA foreign_keys=ON; BEGIN;')
    const dir=fileURLToPath(new URL('./drizzle/',import.meta.url))
    for (const f of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort()) db.exec(readFileSync(join(dir,f),'utf8'))
    function insert(table,rows) {
      const fields=db.prepare('PRAGMA table_info('+table+')').all().map(row=>row.name)
      const sql=db.prepare('INSERT INTO '+table+' VALUES ('+fields.map(()=>'?').join(',')+')')
      for (const row of rows) sql.run(...fields.map(field=>row[field]))
    }
    for (const table of tables) insert(table,data[table])
    for (const file of state.files) insert('crona_parts',await verified(file))
    if (db.prepare('SELECT count(*) n FROM crona_parts').get().n!==state.parts ||
        db.prepare('SELECT 1 FROM crona_imports i WHERE NOT EXISTS (SELECT 1 FROM crona_parts WHERE import_id=i.id)').get() ||
        db.prepare('PRAGMA foreign_key_check').get() || db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')
      throw Error('Restored database did not pass validation')
    db.exec('COMMIT')
    db.close()
  } catch (e) {
    db?.close()
    unlinkSync(destination)
    throw e
  }
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const [, , folder, day, destination, digest]=process.argv
  await restore(key=>readFileSync(join(folder,key),'utf8'),day,destination,digest)
  console.log('Копия восстановлена и проверена.')
}
