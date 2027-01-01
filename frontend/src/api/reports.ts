import { apiFetch } from './transport'
import { z } from 'zod'
import { parseResponse } from './response'

const n = z.number().int().nonnegative()
const metric = z.number().nullable()
const hour = n.max(23)
const salesHour = z.object({hour, receipt_count: n, revenue_kopecks: n})
const interval = z.object({ starts_at: z.iso.datetime({offset:true}), ends_at: z.iso.datetime({offset:true}), additional_cashiers: n })
const staffingHour = z.object({
  estimate:z.object({
    method:z.enum(['mean','ridge_trend']), receipts:n, observations:n.min(4).max(8),
    validation_days:n.min(2).max(6), mean_absolute_error:z.number().nonnegative(),
  }).refine(e=>e.observations===e.validation_days+2).nullish(),
  hour, observed_days:n, recorded_receipts:n, scheduled_hours:z.number().nonnegative(),
  samples:z.array(z.object({date:z.iso.date(), receipts:n})).nullable(),
  planning_receipts:n.nullable(), recommended_cashiers:n.nullable(), scheduled_min_cashiers:n,
  additional_cashiers:n.nullable(), is_peak:z.boolean(), reinforcement_intervals:z.array(interval).nullable(),
})
const operationHour = z.object({
  hour, visitors:n.nullable(), receipts:n, services:n, over_target:n, matched_receipts:n,
  mean_service_seconds:metric, p90_service_seconds:metric, mean_wait_seconds:metric, receipts_per_100_visitors:metric,
})
const workloadHour = z.object({hour,receipt_count:n,cashier_count:n,cashier_hours:z.number(),
  receipts_per_cashier:metric,receipts_per_cashier_hour:metric})
function hours<T extends z.ZodType<{hour:number}>>(row: T) {
  return z.array(row).length(24).refine(rows => rows.every((r,i) => r.hour===i))
}
const common = z.object({date:z.iso.date(), timezone:z.literal('Europe/Moscow')})
const salesDay = z.object({
  date:z.iso.date(), receipt_count:n, revenue_kopecks:n, average_receipt_kopecks:n.nullable(),
  peak_hour:hour.nullable(), hourly:hours(salesHour),
})
const schemas = {
  sales: common.extend({...salesDay.shape, previous_week:salesDay.nullable()}).refine(day =>
    !day.previous_week || (day.previous_week.receipt_count > 0 &&
      Date.parse(day.date) - Date.parse(day.previous_week.date) === 7 * 86400000)),

  menu: common.extend({receipt_count:n,receipts_with_items:n,dishes:z.array(z.object({
    product_id:z.string(), name:z.string(), units_sold:n, receipt_count:n,
  }))}),
  operations: common.extend({
    visitors:n.nullable(), visitor_hours:n, visitor_peak_hours:z.array(hour), services:n, wait_samples:n,
    mean_wait_seconds:metric, mean_service_seconds:metric, service_target_seconds:n, over_target:n,
    findings:z.array(z.object({hour,code:z.string(),action:z.string()})), hourly:hours(operationHour),
  }),
  workload: common.extend({hourly:hours(workloadHour)}),
  staffing: common.extend({
    has_schedule:z.boolean(), baseline_days:n, history_dates:z.array(z.iso.date()).nullable().transform(d=>d??[]),
    baseline_receipts_per_cashier_hour:z.number().positive().nullable(), hourly:hours(staffingHour),
  }),
  pilot: common.extend({
    days:z.array(z.object({
      date:z.iso.date(), cashier_hours:z.number().nonnegative(),
      hourly:hours(z.object({hour, visitors:n.nullable(), receipts:n, cashier_hours:z.number().nonnegative(),
        wait_samples:n, median_wait_seconds:z.number().nonnegative().nullable()})),
    })).min(1).max(14),
  }).refine(d => d.days.every((day,i) =>
    Date.parse(d.date)-Date.parse(day.date)===(d.days.length-i-1)*86400000)),
  purchasing: common.extend({
    status:z.enum(['ready','partial','insufficient_history']),history_dates:z.array(z.string()),
    incomplete_dates:z.array(z.string()), no_sales_dates:z.array(z.string()),
    total_cost_kopecks:n.nullable(), missing_recipes:z.array(z.string()), missing_stock:z.array(z.string()),
    unit_conflicts:z.array(z.string()), ingredients:z.array(z.object({
      ingredient_id:z.string(), name:z.string(), unit:z.enum(['pcs','g','ml']), required:n, on_hand:n,
      reserve:n, deficit:n, pack_size:n, packs:n, cost_kopecks:n.nullable(),
    })),
    products:z.array(z.object({product_id:z.string(),name:z.string(),portions:n,model:z.string(),validation_mae_portions:metric})),
  }),
  metrics: common.extend({metrics:z.array(z.object({
    source_id:z.string(), metric:z.string(),unit:z.string(),samples:n, mean:z.number(),min:z.number(),max:z.number(),
    baseline_mean:metric, baseline_days:n, anomaly:z.enum(['insufficient_history','high','low','normal']),
  }))}),
}
export const staffingSchema = schemas.staffing
export const tabs = {
  sales:['Продажи','daily'],
  workload:['Нагрузка','cashier-workload'], staffing:['План смены','staffing-recommendations'],
  pilot:['Проверка смен','pilot'], operations:['Обслуживание','operations'], menu:['Меню','menu'],
  purchasing:['Закупки','purchasing'],metrics:['Показатели','metrics'],
} as const
export type ReportTab = keyof typeof schemas
export type Reports = { [K in ReportTab]: z.infer<typeof schemas[K]> }
export type Sales = Reports['sales']
export type Staffing = Reports['staffing']
export type Report = { [K in ReportTab]: {tab:K; data: Reports[K]} }[ReportTab]

export async function getReport(id: string, date: string, tab: ReportTab, signal: AbortSignal): Promise<Report> {
  const path = `/api/businesses/${encodeURIComponent(id)}/analytics/${tabs[tab][1]}?date=${encodeURIComponent(date)}`
  const result = schemas[tab].safeParse(await parseResponse(await apiFetch(path, {signal})))
  if (!result.success || result.data.date !== date) {
    throw new Error('Получен неполный отчёт или данные за другую дату. Проверьте версию сервера.')
  }
  // The same discriminant selects the validator and the renderer.
  return { tab, data:result.data } as Report
}
