import { parseResponse } from './response'

export type SalesHour = { hour: number; receipt_count: number; revenue_kopecks: number }
export type Sales = {
  date: string; timezone: string; receipt_count: number; revenue_kopecks: number
  peak_hour: number | null; hourly: SalesHour[]
}
export type Interval = { starts_at: string; ends_at: string; additional_cashiers: number }
export type StaffingHour = {
  hour: number; planning_receipts: number | null; recommended_cashiers: number | null
  scheduled_min_cashiers: number; additional_cashiers: number | null; is_peak: boolean
  reinforcement_intervals: Interval[] | null
}
export type Staffing = { date: string; timezone: string; hourly: StaffingHour[] }
export type ReportTab = 'sales' | 'staffing'
export type Report = { tab: 'sales'; data: Sales } | { tab: 'staffing'; data: Staffing }

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function optionalCount(value: unknown): value is number | null {
  return value === null || count(value)
}

function interval(value: unknown): value is Interval {
  return record(value) && count(value.additional_cashiers)
    && typeof value.starts_at === 'string' && Number.isFinite(Date.parse(value.starts_at))
    && typeof value.ends_at === 'string' && Number.isFinite(Date.parse(value.ends_at))
}

function isStaffingHour(h: unknown): h is StaffingHour {
  return record(h) && count(h.hour) && optionalCount(h.planning_receipts)
    && optionalCount(h.recommended_cashiers) && count(h.scheduled_min_cashiers)
    && optionalCount(h.additional_cashiers) && typeof h.is_peak === 'boolean'
    && (h.reinforcement_intervals === null || (Array.isArray(h.reinforcement_intervals) && h.reinforcement_intervals.every(interval)))
}

export async function getReport(id: string, date: string, tab: ReportTab, signal: AbortSignal): Promise<Report> {
  const route = tab === 'sales' ? 'daily' : 'staffing-recommendations'
  const response = await fetch(`/api/businesses/${encodeURIComponent(id)}/analytics/${route}?date=${encodeURIComponent(date)}`, { signal })
  const data = await parseResponse(response)
  if (!record(data) || data.date !== date || data.timezone !== 'Europe/Moscow' ||
      !Array.isArray(data.hourly) || data.hourly.length !== 24 ||
      !data.hourly.every((row, i) => row?.hour === i)) {
    throw new Error('Сервер вернул неполный почасовой отчёт.')
  }
  const { hourly, timezone } = data
  if (tab === 'sales' && count(data.receipt_count) && count(data.revenue_kopecks) &&
      optionalCount(data.peak_hour) && hourly.every(h => count(h.receipt_count) && count(h.revenue_kopecks))) {
    return { tab, data: { date, timezone, receipt_count: data.receipt_count, revenue_kopecks: data.revenue_kopecks, peak_hour: data.peak_hour, hourly } }
  }
  if (tab === 'staffing' && hourly.every(isStaffingHour)) {
    return { tab, data: { date, timezone, hourly } }
  }
  throw new Error('Формат отчёта отличается от ожидаемого. Проверьте версию бэкенда.')
}
