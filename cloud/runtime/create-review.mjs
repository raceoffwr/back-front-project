// Run on the operator's machine. Copy only review.json to the server.
import {isAbsolute,join} from 'node:path'
import {mkdirSync,writeFileSync} from 'node:fs'
import {issueReview} from './review.mjs'

const [directory, origin, lastDay] = process.argv.slice(2)
if (!directory || !isAbsolute(directory) || !origin || new URL(origin).origin!==origin ||
    !origin.startsWith('http://') || !/^\d{4}-\d{2}-\d{2}$/.test(lastDay))
  throw Error('Expected an absolute path to a new directory, an HTTP origin and the last day YYYY-MM-DD.')
const expires = Date.parse(lastDay+'T00:00:00Z') + 21*3600000
if (!Number.isFinite(expires) || new Date(expires).toISOString().slice(0,10)!==lastDay ||
    expires<=Date.now() || expires>Date.now()+45*86400000) throw Error('Choose a valid date within 45 days.')
const {config,password} = issueReview('crona_test',expires)
const message = [
  'Привет! Это команда Crona. Проект уже работает на сервере «Дела».',
  'Для проверки открой '+origin+'/review',
  '',
  'Логин — '+config.login,
  'Тестовый пароль — '+password,
  '',
  'Регистрироваться не нужно. Доступ действует по '+lastDay.split('-').reverse().join('.')+' включительно по Москве.',
  'После входа откроется «Кафе у парка». В «Плане смены» за 7 декабря посмотри, сколько кассиров нужно добавить в 12:00 и в 12:30.',
  'Для пробной загрузки учебных файлов есть открытое демо '+origin+'/',
].join('\n')
mkdirSync(directory,{mode:0o700})
const options={mode:0o600,flag:'wx'}
writeFileSync(join(directory,'review.json'),JSON.stringify(config),options)
writeFileSync(join(directory,'Организатору.txt'),message+'\n',options)
