import {DatabaseSync} from 'node:sqlite'
import {readFileSync,readdirSync} from 'node:fs'

export function openDB(path) {
  const sqlite=new DatabaseSync(path)
  sqlite.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;')
  const migrations=new URL('../drizzle/',import.meta.url)
  function transaction(fn) {
    sqlite.exec('BEGIN IMMEDIATE')
    try {
      const result=fn()
      sqlite.exec('COMMIT')
      return result
    } catch (error) {
      sqlite.exec('ROLLBACK')
      throw error
    }
  }
  transaction(()=>{
    sqlite.exec('CREATE TABLE IF NOT EXISTS crona_migrations (file TEXT PRIMARY KEY NOT NULL)')
    const applied=sqlite.prepare('SELECT file FROM crona_migrations WHERE file=?')
    const record=sqlite.prepare('INSERT INTO crona_migrations VALUES (?)')
    for(const file of readdirSync(migrations).filter(f=>f.endsWith('.sql')).sort()) {
      if (applied.get(file)) continue
      sqlite.exec(readFileSync(new URL(file,migrations),'utf8'))
      record.run(file)
    }
  })
  // D1-compatible statements let both deployments share all authorization and import logic.
  const db={
    prepare(sql) {
      const stmt=sqlite.prepare(sql)
      function bind(...args) {
        const run=()=>({meta:stmt.run(...args)})
        const all=()=>({results:stmt.all(...args)})
        return {run,all,first:()=>stmt.get(...args),bind,batch:()=>stmt.columns().length?all():run()}
      }
      return bind()
    },
    batch:list=>transaction(()=>list.map(s=>s.batch())),
  }
  return {sqlite,db}
}
