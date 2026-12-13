import {copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync} from 'node:fs'
import {dirname, resolve, join} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const dist = resolve(root, '../frontend/dist')
if (!process.argv[2]) throw Error('Укажите каталог исходников облачной версии Crona.')
const site = resolve(process.argv[2])
// Accept the hosting manifest in the project root or its configuration directory.
const candidates = [site, ...readdirSync(site,{withFileTypes:true})
  .filter(entry => entry.isDirectory() && entry.name.startsWith('.') && entry.name !== '.git')
  .map(entry => join(site,entry.name))]
  .map(dir => join(dir,'hosting.json')).filter(file => existsSync(file))
if (candidates.length !== 1) throw Error('В проекте должен быть один файл hosting.json.')
const config = JSON.parse(readFileSync(candidates[0],'utf8'))
if (!config.project_id || config.d1 !== 'DB' || config.r2 !== 'BACKUPS' || config.static ||
    !existsSync(join(site,'scripts/vite/sites-vite-plugin.ts'))) {
  throw Error('Нужен проект с Vinext, D1 (DB) и R2 (BACKUPS).')
}

const html = readFileSync(join(dist,'index.html'),'utf8')
const main = html.match(/src="\/(assets\/index-[\w-]+\.js)"/)?.[1]
if (!main || !readFileSync(join(dist,main),'utf8').includes('account=1') ||
    !existsSync(join(dist,'live/worker.js')) || !existsSync(join(dist,'demo.json'))) {
  throw Error('Сначала выполните npm run build:cloud в каталоге frontend.')
}

function sync(from, to, immutable = false) {
  for (const entry of readdirSync(from,{withFileTypes:true})) {
    const source = join(from,entry.name)
    const target = join(to,entry.name)
    if (entry.isDirectory()) sync(source,target,immutable)
    else if (entry.isFile()) {
      if (immutable && existsSync(target) && !readFileSync(source).equals(readFileSync(target)))
        throw Error('Миграция уже существует. Создайте новый SQL-файл.')
      mkdirSync(dirname(target),{recursive:true})
      copyFileSync(source,target)
    }
  }
}

sync(join(root,'drizzle'),join(site,'drizzle'),true)
sync(join(root,'app'),join(site,'app'))
for (const name of ['assets','live']) sync(join(dist,name),join(site,'public',name))
for (const name of ['demo.json','crona-logo.png','example-receipt.json'])
  copyFileSync(join(dist,name),join(site,'public',name))
copyFileSync(join(dist,'index.html'),join(site,'shell.html'))
copyFileSync(join(root,'BACKUP.md'),join(site,'BACKUP.md'))
console.log('Исходники и статические файлы скопированы. Выполните сборку проекта и проверьте её перед публикацией.')
