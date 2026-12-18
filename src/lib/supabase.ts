import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const configured = Boolean(url && key)

export const supabase = createClient(url ?? 'http://localhost', key ?? 'missing')

export type Role = 'admin' | 'staff' | 'dealer' | 'viewer'

export const ROLE_LABEL: Record<Role, string> = {
  admin: '관리자',
  staff: '사무직원',
  dealer: '딜러',
  viewer: '열람자',
}

export interface Profile {
  id: string
  email: string
  name: string
  role: Role
  active: boolean
  login_id: string | null
}

export interface Partner {
  id: string
  code: string
  name: string
  contact_name: string | null
  ceo: string | null
  biz_no: string | null
  phone: string | null
  email: string | null
  bank: string | null
  account_no: string | null
  contract_status: string | null
  edu_refresh_on: string | null
  memo: string | null
  archived_at: string | null
}

export interface Client {
  id: string
  code: string
  kind: string
  name: string
  ceo: string | null
  biz_no: string
  address: string | null
  department: string | null
  partner_id: string | null
  boryung_own_code: string | null
  archived_at: string | null
  care_no?: string | null
  start_date?: string | null
  biz_type?: string | null
  biz_item?: string | null
  phone?: string | null
  fax?: string | null
  zipcode?: string | null
  address_detail?: string | null
  bed_size?: string | null
  rx_type?: string | null
  closed_type?: string | null
  closed_on?: string | null
  allowed_products?: string | null
  client_class?: string | null
  pay_type?: string | null
  rx_start_month?: string | null
  note?: string | null
  created_at?: string | null
  updated_at?: string | null
  created_by?: string | null
  updated_by?: string | null
  allowed_type?: string | null
}

/** 처방월 'YYYY-MM' ↔ DB date 'YYYY-MM-01' */
export const toMonthDate = (ym: string) => `${ym}-01`
export const fromMonthDate = (d: string) => d.slice(0, 7)

/** 오늘 기준 기본 처방월 = 지난달 */
export function defaultRxMonth(today = new Date()): string {
  const d = new Date(today.getFullYear(), today.getMonth() - 1, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export const won = (n: number | null | undefined) =>
  n == null ? '' : Math.round(n).toLocaleString('ko-KR')

export function errText(e: unknown): string {
  if (!e) return ''
  if (typeof e === 'string') return e
  if (typeof e === 'object' && e && 'message' in e) return String((e as { message: unknown }).message)
  return String(e)
}
