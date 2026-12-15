import { useCallback, useEffect, useState } from 'react'
import { supabase, type Client, type Partner } from './supabase'

/** 간단한 불러오기 훅: [data, loading, error, reload] */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps)
  const reload = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setData(await run())
    } catch (e) {
      setError(e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e))
    } finally {
      setLoading(false)
    }
  }, [run])
  useEffect(() => {
    void reload()
  }, [reload])
  return { data, loading, error, reload, setData }
}

/** supabase 응답에서 data 를 꺼내고 error 면 throw */
export async function q<T>(p: PromiseLike<{ data: T | null; error: unknown }>): Promise<T> {
  const { data, error } = await p
  if (error) throw error
  return data as T
}

export const loadPartners = (includeArchived = false) =>
  q<Partner[]>(
    includeArchived
      ? supabase.from('partners').select('*').order('code')
      : supabase.from('partners').select('*').is('archived_at', null).order('code'),
  )

export const loadClients = () => q<Client[]>(supabase.from('clients').select('*').order('code'))

export interface MonthSetting {
  rx_month: string
  deadline: string
  boryung_deadline: string | null
  stats_locked: boolean
}

export async function loadMonthSetting(month: string): Promise<MonthSetting | null> {
  const { data } = await supabase.from('month_settings').select('*').eq('rx_month', month).maybeSingle()
  return data as MonthSetting | null
}

// 날짜가 매년 같은 공휴일 (설·추석·부처님오신날·대체공휴일은 해마다 달라 관리자가 마감일을 고친다)
const FIXED_HOLIDAYS = ['01-01', '03-01', '05-05', '06-06', '08-15', '10-03', '10-09', '12-25']

/** 기본 딜러 마감일: 처방월 다음 달, 영업일(평일, 고정 공휴일 제외) 기준 5일째 */
export function defaultDeadline(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(y, m, 1) // m 은 1-base 이므로 다음 달 1일
  let n = 0
  for (;;) {
    const w = d.getDay()
    const md = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    if (w !== 0 && w !== 6 && !FIXED_HOLIDAYS.includes(md)) n++
    if (n === 5) break
    d.setDate(d.getDate() + 1)
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 오늘부터 남은 날 (D-n). 지났으면 음수 */
export function daysUntil(date: string) {
  const t = new Date()
  t.setHours(0, 0, 0, 0)
  return Math.round((new Date(`${date}T00:00:00`).getTime() - t.getTime()) / 86400000)
}

export async function signedUrl(bucket: string, path: string): Promise<string | null> {
  const { data } = await supabase.storage.from(bucket).createSignedUrl(path, 60 * 10)
  return data?.signedUrl ?? null
}

/** 파일명 규칙: 거래처명_26년11월_1.jpg */
export function statFileName(clientName: string, ym: string, n: number, ext: string) {
  const [y, m] = ym.split('-')
  return `${clientName}_${y.slice(2)}년${Number(m)}월_${n}.${ext}`
}

/** 저장소 경로에는 한글 대신 안전한 이름을 쓴다 */
export function safeKey(name: string) {
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : 'bin'
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
}
