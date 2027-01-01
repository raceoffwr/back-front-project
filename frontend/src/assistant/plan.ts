import type { Staffing } from '../api/reports'

// A limit affects the proposed reinforcement only. It never rewrites the
// existing roster or the original staffing recommendation.
export function scenario(data:Staffing,hour:number,limit:string,price:string) {
  const h=data.hourly[hour]
  const required=h.recommended_cashiers
  const baseline=data.baseline_receipts_per_cashier_hour
  const capacity=/^[1-9]\d{0,2}$/.test(limit)?Number(limit):null
  const wage=price && /^\d{1,6}([.,]\d{1,2})?$/.test(price)?Number(price.replace(',','.')):null
  const invalid=(!!limit && !capacity) || (!!price && (wage===null || wage<=0))
  const target=required===null?null:Math.min(capacity??required,required)
  const intervals=(h.reinforcement_intervals??[]).map(span=>{
    const current=required!-span.additional_cashiers
    const extra=Math.max(0,target!-current)
    const duration=(Date.parse(span.ends_at)-Date.parse(span.starts_at))/60000
    return {...span,current,extra,duration}
  })
  const minutes=intervals.reduce((sum,i)=>sum+i.duration*i.extra,0)
  const hasPlan=data.has_schedule && h.scheduled_hours>0
  return {h,required,baseline,capacity,wage,invalid,intervals,minutes,hasPlan}
}
