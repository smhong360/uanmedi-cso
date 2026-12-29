import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, errText, won } from '../lib/supabase'
import { useLoad, q } from '../lib/data'
import RecordTable, { type Col } from '../components/RecordTable'

export interface Policy {
  id?: string
  name: string
  active: boolean
  product_tag: string | null
  product_codes: string[] | null
  target: '신규 거래처' | '신규 품목'
  rate_kind: '고정' | '가산'
  rate_value: number
  new_from: string
  new_to: string
  benefit_until: string
  min_clinic: number | null
  min_hospital: number | null
  min_amount: number | null
  grace_months: number
  increment_only: boolean
  apply_dealer: boolean
  note: string | null
  archived_at?: string | null
}

const ym = (d: string | null) => (d ? d.slice(0, 7).replace('-', '.') : '')
const COLS: Col<Policy>[] = [
  { key: 'name', label: '정책 이름', required: true },
  { key: 'active', label: '사용', type: 'bool', render: (p) => (p.active ? '사용' : '중지') },
  { key: 'target', label: '대상', type: 'select', required: true, options: [{ value: '신규 거래처', label: '신규 거래처' }, { value: '신규 품목', label: '신규 품목 (그 품목 무실적처)' }] },
  { key: 'product_tag', label: '품목 (요율표 참고 사항 값)', render: (p) => p.product_tag ?? (p.product_codes ?? []).join(', ') },
  { key: 'rate_kind', label: '요율 방식', type: 'select', required: true, options: [{ value: '고정', label: '고정 (그 요율)' }, { value: '가산', label: '가산 (기본요율 + 값)' }] },
  { key: 'rate_value', label: '요율 값(%)', type: 'number', required: true, render: (p) => (p.rate_kind === '고정' ? `${p.rate_value}%` : `+${p.rate_value}%`) },
  { key: 'new_from', label: '신규 인정 시작', type: 'date', required: true, render: (p) => `${ym(p.new_from)} ~ ${ym(p.new_to)}` },
  { key: 'new_to', label: '신규 인정 끝', type: 'date', required: true, hideInList: true },
  { key: 'benefit_until', label: '우대 마지막 처방월', type: 'date', required: true, render: (p) => ym(p.benefit_until) },
  { key: 'min_clinic', label: '최소 실적 의원급(정책 품목 합산)', type: 'number', render: (p) => minText(p) },
  { key: 'min_hospital', label: '최소 실적 병원급(정책 품목 합산)', type: 'number', hideInList: true },
  { key: 'min_amount', label: '최소 실적(거래처 처방금액)', type: 'number', hideInList: true },
  { key: 'grace_months', label: '신규처 유예(개월)', type: 'number', hideInList: true },
  { key: 'increment_only', label: '기준 실적 있으면 증가분만', type: 'bool', hideInList: true },
  { key: 'apply_dealer', label: '딜러 정산에도 적용', type: 'bool', render: (p) => (p.apply_dealer ? 'Y' : 'N') },
  { key: 'note', label: '메모', hideInList: true },
]
function minText(p: Policy) {
  if (p.target === '신규 거래처') return `의원 ${won(p.min_clinic ?? 0)} / 병원 ${won(p.min_hospital ?? 0)}`
  return `${won(p.min_amount ?? 0)}${p.grace_months ? ` (신규처 ${p.grace_months}개월 유예)` : ''}`
}

/** 정산 정책: 소액처 기준 + 프로모션 정책 표. 정산서 만들기(다시 만들기) 때 적용된다. */
export default function SettlePolicies({ embedded = false, onChanged }: { embedded?: boolean; onChanged?: () => void } = {}) {
  const { isAdmin } = useAuth()
  const [msg, setMsg] = useState('')
  const data = useLoad(async () => {
    const [policies, company] = await Promise.all([
      q<Policy[]>(supabase.from('settle_policies').select('*').order('created_at')),
      q<{ small_client_min: number; small_client_grace_months: number } | null>(
        supabase.from('company').select('small_client_min, small_client_grace_months').maybeSingle(),
      ),
    ])
    return { policies, company }
  }, [])
  const [small, setSmall] = useState<{ min: string; grace: string } | null>(null)
  const c = data.data?.company
  const s = small ?? { min: String(c?.small_client_min ?? 100000), grace: String(c?.small_client_grace_months ?? 3) }

  async function saveSmall() {
    const r = await supabase
      .from('company')
      .update({ small_client_min: Number(s.min.replace(/[^0-9]/g, '')) || 0, small_client_grace_months: Number(s.grace) || 0 })
      .eq('id', 1)
    setMsg(r.error ? errText(r.error) : '소액처 기준을 저장했습니다. 작성중인 정산서는 [다시 만들기]를 누르면 반영돼요.')
    setSmall(null)
    void data.reload()
  }

  return (
    <div>
      {!embedded && <h1>정산 정책</h1>}
      <p className="muted">
        정산서를 만들 때(다시 만들기 포함) 아래 규칙이 자동으로 적용돼요. 신규 거래처 여부는 거래처 관리의 '처방시작월'로,
        신규 품목 여부는 그 거래처가 그 품목을 처음 처방한 달로 판단해요. 확정된 정산서는 바뀌지 않아요.
      </p>
      {msg && <div className="msg">{msg}</div>}
      {data.error && <div className="msg error">{data.error}</div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <b>소액처</b>
        <span className="muted"> · 거래처별 한 달 보령 제출 처방금액 합계가 기준 미만이면 정산금 0원</span>
        <div className="row" style={{ marginTop: 8 }}>
          <label className="row">
            기준 금액
            <input value={s.min} disabled={!isAdmin} onChange={(e) => setSmall({ ...s, min: e.target.value })} style={{ width: 120 }} />원 미만
          </label>
          <label className="row">
            신규처 유예
            <input value={s.grace} disabled={!isAdmin} onChange={(e) => setSmall({ ...s, grace: e.target.value })} style={{ width: 60 }} />
            개월 (처방시작월부터)
          </label>
          {isAdmin && (
            <button className="secondary" onClick={saveSmall}>
              저장
            </button>
          )}
        </div>
      </div>

      <h2 style={{ fontSize: 16 }}>프로모션 정책</h2>
      <RecordTable<Policy>
        cols={COLS}
        rows={data.data?.policies ?? []}
        editable={isAdmin}
        addLabel="정책 추가"
        blank={() => ({ active: true, target: '신규 거래처', rate_kind: '고정', grace_months: 0, increment_only: false, apply_dealer: true })}
        onSave={async (row, isNew) => {
          const { id, archived_at, ...rest } = row
          void archived_at
          const r = isNew
            ? await supabase.from('settle_policies').insert(rest)
            : await supabase.from('settle_policies').update(rest).eq('id', id!)
          if (r.error) return errText(r.error)
          setMsg('정책을 저장했습니다. 작성중인 정산서는 [다시 만들기]를 누르면 반영돼요.')
          await data.reload()
          onChanged?.()
          return null
        }}
        onArchive={async (row) => {
          const r = await supabase.from('settle_policies').update({ archived_at: new Date().toISOString() }).eq('id', row.id!)
          if (r.error) return errText(r.error)
          await data.reload()
          return null
        }}
      />
    </div>
  )
}
