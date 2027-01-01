export function hourLabel(hour: number) {
  return `${String(hour).padStart(2, '0')}:00`
}

const clock=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
export function localClock(instant:string){
  const full=clock.format(new Date(instant))
  const fraction=instant.match(/\.(\d+)/)?.[1]
  return fraction ? full+','+fraction : full.replace(/:00$/,'')
}
export const numberLabel=(value:number)=>value.toLocaleString('ru-RU',{maximumFractionDigits:2})
export const dayLabel=(date:string)=>new Date(date).toLocaleDateString('ru-RU',{timeZone:'UTC',day:'2-digit',month:'2-digit'})
export const windowLabel=(hour:number)=>hourLabel(hour)+'–'+hourLabel(hour+1)
