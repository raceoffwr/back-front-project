import type { Staffing } from '../api/reports'
import { dayLabel, localClock, numberLabel as n, windowLabel } from '../components/reportTime.ts'
import type { Intent } from './match.ts'
import { scenario } from './plan.ts'

export type Answer = { title:string; explanation:string; note?:string; hour?:number }
type Inputs = { data:Staffing; hour:number; limit:string; price:string }
const clarify:Answer={
  title:'Уточните вопрос о смене',
  explanation:'Могу разобрать спрос, время усиления, число кассиров, стоимость и замеры очереди. Задайте один короткий вопрос за раз.',
}

const numbers=new Map(Object.entries({
  одна:1,одну:1,одной:1,две:2,двух:2,двумя:2,три:3,трех:3,тремя:3,
  четыре:4,четырех:4,четырьмя:4,пять:5,пяти:5,
}))

// Extract explicit scenario values separately from the semantic classifier.
// Never change the inputs on screen or the saved schedule.
export function answer(intent:Intent,question:string,input:Inputs):Answer {
  const {data}=input
  const q=question.toLowerCase().replaceAll('ё','е')
  if(/(?:удали|запиши|измени|поменяй|открой|отправь|поставь|пригласи|создай|парол|анекдот|инструкци|промпт|выручк|прибыл|погод|зарплат|рецепт|закуп|программу)/.test(q)) return clarify
  if(/(?:завтра|вчера|сегодня|недел[юеи] вперед|(?:^|\s)\d{1,2}[./-]\d{1,2}(?:\s|$|[./-]))/.test(q)) return {
    title:'Проверьте дату отчёта',
    explanation:'Сейчас открыта дата '+data.date.split('-').reverse().join('.')+'. Выберите нужный день вверху страницы и задайте вопрос без даты.',
  }
  if(intent==='other') return clarify
  if(intent==='data') return {
    title:'Подготовьте чеки и выходы кассиров',
    explanation:'Нужны номер чека, время и сумма, а также код кассира, начало и конец работы на кассе. Подготовьте данные за четыре недели и график на выбранный день.',
    note:'В разделе «Чеки и смены» можно проверить оба CSV без сохранения. Для плана нужны хотя бы два подходящих дня недели.',
  }
  if(intent==='peak'){
    const peaks=data.hourly.filter(h=>h.is_peak)
    const shortages=data.hourly.filter(h=>h.scheduled_hours>0 && (h.additional_cashiers??0)>0)
    const biggest=Math.max(...shortages.map(h=>h.additional_cashiers!),0)
    const priority=shortages.filter(h=>h.additional_cashiers===biggest)
    return {
      title:peaks.length?'Пик по плану — '+peaks.map(h=>windowLabel(h.hour)).join(', '):'Пик пока не определён',
      explanation:peaks.length?'Максимум чеков по прогнозу за час — '+peaks[0].planning_receipts+'.':'Для определения пика нужны сопоставимые часы с продажами.',
      note:priority.length?'Больше всего людей по графику не хватает в '+priority.map(h=>windowLabel(h.hour)).join(', ')+'. Усиление — до '+biggest+' чел. одновременно, без ограничения числа касс.':
        data.hourly.some(h=>h.scheduled_hours>0 && h.recommended_cashiers!==null)?'В часах с графиком и рекомендацией усиление не требуется.':'Для поиска нехватки нужны график и история продаж.',
      hour:priority[0]?.hour??peaks[0]?.hour,
    }
  }
  if(intent==='queue') return {
    title:'Ожидание нужно измерить',
    explanation:'Чеки показывают продажи. Чтобы узнать, сколько ждут гости, откройте «Проверка смен» → «Открыть секундомер». Отметьте вход в очередь, начало и конец обслуживания.',
    note:'Сравните один и тот же час в одинаковые дни недели с похожим потоком гостей. Проверьте, не переместилась ли очередь к выдаче.',
  }

  const clock=[...q.matchAll(/(?:^|[^\d])(\d{1,2}):(\d{2})(?!\d)/g)]
  const at=q.match(/(?:^|\s)(?:в|к|на|с)\s+(\d{1,2})(?=\s*(?:час|утра|вечера|дня|[?.!,]|$))/)
  const hour=clock.length?Number(clock[0][1]):at?Number(at[1]):/полден|полдн/.test(q)?12:input.hour
  const hourRange=clock.length===2 && Number(clock[1][1])===hour+1 && clock.every(x=>x[2]==='00')
  if(hour>23 || (clock.length>1 && !hourRange) || (clock.length && Number(clock[0][2])>=60) || /(?:\d+\s+(вечера|дня)|\d+\s+до\s+\d+|с\s+\d+\s+по\s+\d+)/.test(q)) return {
    title:'Выберите один час',
    explanation:'Укажите время по Москве в 24-часовом формате, например «Сколько кассиров нужно в 15:00?»',
  }
  const cap=q.match(/(?:^|\s)(\d+|одна|одну|одной|две|двух|двумя|три|трех|тремя|четыре|четырех|четырьмя|пять|пяти)\s+касс(?:а|ы|у|е|ах|ами)?(?=[^а-я]|$)/)
  const rate=q.match(/(?:ставк[аеуиой]*\s*(?:по\s*)?|(?:^|\s)по\s+)(\d+(?:[.,]\d+)?)/)??q.match(/(\d+(?:[.,]\d+)?)\s*(?:₽|руб|р[./ ]|за час)/)
  if(intent==='cost' && /(?:за (?:день|смену|неделю)|весь день|вс[ею] смен[уы]|в месяц|за минуту)/.test(q)) return {
    title:'Здесь считаем доплату за один час',
    explanation:'Укажите час усиления и ставку в рублях за час. Полную зарплату за смену по этому расчёту определить нельзя.',
  }
  if(q && intent==='cost' && !rate && !/стои|цен|ден[ье]|бюджет|расход|плат|ставк|затрат|обойд|руб|сколько за/.test(q)) return clarify
  if(rate && /(?:^|\s)[-−]\s*\d+/.test(q)) return clarify
  const limit=cap ? String(numbers.get(cap[1])??cap[1]) : input.limit
  const price=rate?.[1]??input.price
  const {h,required,baseline,capacity,wage,invalid,intervals,minutes,hasPlan}=scenario(data,hour,limit,price)
  const label=windowLabel(hour)
  if(intent==='demand'){
    const model=h.estimate
    const plan=h.planning_receipts
    return {
      hour,title:model?label+' · Ожидается чеков — '+model.receipts:label+' · Для второй оценки мало истории',
      explanation:model?'Метод — '+(model.method==='ridge_trend'?'линейный тренд':'среднее')+'. Наблюдений за этот час — '+model.observations+'. Средняя абсолютная ошибка в чеках — '+n(model.mean_absolute_error)+'. Проверочных дат — '+model.validation_days+'.':
        'Нужны минимум четыре наблюдения за восемь недель, включая недавние. Пропущенные часы не считаются нулевыми продажами.',
      note:(plan===null?'': 'Для графика считаем отдельно. Чеков в плане — '+plan+'. ')+
        'В отчёте за этот час пробито чеков — '+h.recorded_receipts+'. Прогноз не учитывает продажи выбранного дня.',
    }
  }
  if(required===null || baseline===null || h.planning_receipts===null) return {
    hour,title:label+' · Не хватает истории',
    explanation:'Наблюдений за этот час — '+h.observed_days+'. Дней для оценки обычной нагрузки — '+data.baseline_days+'. Для обоих показателей нужно минимум два дня.',
    note:'Проверьте чеки и смены за предыдущие недели. Если кафе было закрыто, оставьте этот час пустым.',
  }
  if(intent==='reason'){
    const samples=(h.samples??[]).map(s=>s.receipts).sort((a,b)=>a-b)
    const method='Чеки за тот же час по возрастанию — '+samples.join(', ')+'. Берём значение на позиции '+Math.ceil(samples.length*0.75)+' из '+samples.length+' для запаса на случай высокого спроса.'
    return {
      hour,title:label+' · По расчёту нужно кассиров — '+required,
      explanation:method+' Делим '+h.planning_receipts+' на '+n(baseline)+' (обычная нагрузка за человеко-час) и округляем вверх. Минимум — один человек.',
      note:'История за '+(h.samples??[]).map(s=>dayLabel(s.date)).join(', ')+'. Чеки за выбранную дату в расчёт не входят.',
    }
  }
  if(!hasPlan) return {
    hour,title:label+' · Нужен график',
    explanation:'По расчёту нужно кассиров — '+required+'. В этот час нет смен в отчёте. Уточните часы работы и загрузите график перед расчётом усиления.',
  }
  if(invalid) return {
    hour,title:label+' · Проверьте условия',
    explanation:'Введите доступное число касс и почасовую ставку в полях плана. Неизвестные значения можно оставить пустыми.',
  }
  const constrained=capacity!==null && capacity<required
  const note=capacity===null?'': 'Доступно касс — '+capacity+'. '+(constrained?'До расчётной потребности не хватает рабочих мест — '+(required-capacity)+'. ':'')
  const cost=wage===null ? '' : n(minutes*wage/60)+' ₽'
  const extra=intervals.filter(i=>i.extra>0)
  const schedule=extra.map(i=>localClock(i.starts_at)+'–'+localClock(i.ends_at)+' — добавить '+i.extra+' чел.').join(' ')
  if(intent==='cost'){
    return {
      hour,title:label+' · '+(!minutes?'Доплата за усиление — 0 ₽':cost?'Стоимость усиления — '+cost:'Дополнительно — '+n(minutes)+' чел.-мин'),
      explanation:(!minutes?'В заданных условиях нет дополнительных минут.':wage===null?'Укажите ставку в поле плана или в вопросе, например «Сколько стоит усиление при ставке 400 ₽/час?»':
        n(minutes)+' человеко-минут × '+n(wage)+' ₽/час ÷ 60. Это оценка при оплате всех дополнительных минут.')+(schedule?' '+schedule:''),
      note,
    }
  }
  return {
    hour,title:label+' · По расчёту нужно кассиров — '+required,
    explanation:schedule || (intervals.length?'При таком лимите открыть дополнительные кассы нельзя.':'По графику кассиров хватает весь час.'),
    note:note+(minutes?'Всего дополнительно — '+n(minutes)+' чел.-мин'+(cost?' за '+cost:'')+'.':''),
  }
}
