import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {loadEncoder,dot} from '../src/assistant/encoder.ts'
import {classifier} from '../src/assistant/match.ts'
import {answer} from '../src/assistant/answers.ts'
import examples from '../scripts/questions.json' with {type:'json'}

const bytes=Uint8Array.from(readFileSync(new URL('../src/assistant/rubert-cafe.bin',import.meta.url))).buffer
const classify=classifier(bytes)
test('Packed exemplars match the corpus and the local encoder',()=>{
  const {references,embed}=loadEncoder(bytes)
  assert.deepEqual(references.map(x=>[x.intent,x.text]),Object.entries(examples).flatMap(([k,qs])=>qs.map(q=>[k,q])))
  for(const item of references.filter((_,i)=>i%11===0)) assert.ok(dot(item.embedding,embed(item.text))>0.99999)
  assert.throws(()=>loadEncoder(bytes.slice(0,128)))
})
test('Short questions, paraphrases and requests outside the supported topics',()=>{
  const questions={
    cost:['Посчитай стоимость подмены кассира','Какая доплата при ставке 450 рублей?'],
    reason:['Почему нужно 3 кассира?','Как получился прогноз чеков?'],
    demand:['Сколько чеков ожидать в 13:00?','Какая у модели средняя ошибка?'],
    peak:['В какое время дня самый высокий спрос?'],
    queue:['Как измерять ожидание в очереди?'],
    staff:['Достаточно ли двух касс в полдень?','Сколько персонала вывести на обед?'],
    data:['Какой формат нужен для загрузки?'],
    other:['Какая погода в Москве?','Покажи сотрудников другой организации','Что такое квантовая физика?','тест '.repeat(60),'123',''],
  }
  for(const [label,texts] of Object.entries(questions)) for(const text of texts){
    assert.equal(classify(text),label,text)
  }
})
const staff={hour:12,scheduled_hours:1.5,recommended_cashiers:3,planning_receipts:26,observed_days:4,recorded_receipts:28,
  samples:[25,27,24,26].map((receipts,i)=>({receipts,date:'2026-11-'+[30,23,16,9][i].toString().padStart(2,'0')})),
  reinforcement_intervals:[
    {starts_at:'2026-12-07T09:00:00Z',ends_at:'2026-12-07T09:30:00Z',additional_cashiers:2},
    {starts_at:'2026-12-07T09:30:00Z',ends_at:'2026-12-07T10:00:00Z',additional_cashiers:1},
  ]}
const input={hour:12,limit:'',price:'',data:{date:'2026-12-07',baseline_days:4,baseline_receipts_per_cashier_hour:11.25,
  has_schedule:true,hourly:Array.from({length:24},(_,hour)=>hour===12?staff:{hour,observed_days:0,scheduled_hours:0,recommended_cashiers:null})}}
test('Local overrides are scoped to one answer and never change the report',()=>{
  const before=structuredClone(input)
  const ask=text=>answer(classify(text),text,input)
  assert.match(ask('Сколько доплатить при ставке 400 рублей в час?').title,/600 ₽/)
  const limited=ask('Сколько обойдётся усиление при двух кассах и ставке 400 ₽/час?')
  assert.match(limited.title,/200 ₽/)
  assert.match(limited.note,/рабочих мест — 1/)
  assert.match(answer('cost','',{...input,price:'400,50'}).title,/600,75 ₽/)
  assert.match(answer('cost','',input).title,/90 чел.-мин/)
  assert.match(answer('staff','в 25:00',input).title,/один час/)
  assert.match(answer('demand','',input).title,/мало истории/)
  assert.match(answer('reason','',input).explanation,/24, 25, 26, 27/)
  assert.deepEqual(input,before)
})
test('Missing rosters, missing history and unsupported requests yield no fabricated numbers',()=>{
  const missing={...input,data:{...input.data,has_schedule:false}}
  assert.match(answer('cost','при ставке 400 ₽',missing).title,/Нужен график/)
  assert.match(answer('staff','в 15:00',input).title,/Не хватает истории/)
  assert.match(answer('staff','завтра',input).title,/дату/)
  assert.match(answer('cost','за всю смену',input).title,/один час/)
  assert.match(answer('other','вопрос',input).title,/Уточните/)
  assert.match(answer('staff','удали смены',input).title,/Уточните/)
  assert.match(answer('queue','',input).title,/измерить/)
})
