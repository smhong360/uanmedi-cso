import { useAuth } from '../lib/auth'
import { supabase, errText, type Partner } from '../lib/supabase'
import { useLoad, loadPartners } from '../lib/data'
import RecordTable, { type Col } from '../components/RecordTable'

type P = Partner & {
  doc_sales_report?: boolean
  doc_biz_reg?: boolean
  doc_bankbook?: boolean
  doc_resubcontract?: boolean
  doc_contract?: boolean
  cso24_submitted_on?: string | null
  edu_new_on?: string | null
}

/** 다음 교육기한 = 최근 보수교육(없으면 신규교육) + 1년 */
function eduDue(p: P): string {
  const base = p.edu_refresh_on || p.edu_new_on
  if (!base) return '미이수'
  const d = new Date(base)
  d.setFullYear(d.getFullYear() + 1)
  const s = d.toISOString().slice(0, 10)
  return d.getTime() < Date.now() ? `${s} (지남)` : s
}

const COLS: Col<P>[] = [
  { key: 'code', label: '코드', required: true },
  { key: 'name', label: '업체명', required: true },
  { key: 'contact_name', label: '담당자명' },
  { key: 'ceo', label: '대표자', hideInList: true },
  { key: 'biz_no', label: '사업자번호' },
  { key: 'phone', label: '연락처' },
  { key: 'email', label: '이메일' },
  { key: 'bank', label: '은행', hideInList: true },
  { key: 'account_no', label: '계좌번호', hideInList: true },
  { key: 'doc_sales_report', label: '판촉영업자신고증', type: 'bool', hideInList: true },
  { key: 'doc_biz_reg', label: '사업자등록증', type: 'bool', hideInList: true },
  { key: 'doc_bankbook', label: '통장사본', type: 'bool', hideInList: true },
  { key: 'doc_resubcontract', label: '재위탁통보서', type: 'bool', hideInList: true },
  { key: 'doc_contract', label: '위수탁계약서', type: 'bool', hideInList: true },
  { key: 'cso24_submitted_on', label: 'CSO24 제출일', type: 'date', hideInList: true },
  { key: 'contract_status', label: '계약상태' },
  { key: 'edu_new_on', label: '신규교육 이수일', type: 'date', hideInList: true },
  { key: 'edu_refresh_on', label: '최근 보수교육', type: 'date', render: (p) => eduDue(p) },
  { key: 'memo', label: '메모', hideInList: true },
]

export default function Partners() {
  const { isStaff } = useAuth()
  const { data, error, reload } = useLoad(() => loadPartners(true) as Promise<P[]>)

  return (
    <div>
      <h1>담당업체</h1>
      <p className="muted">교육 칸은 다음 교육기한(최근 이수일 + 1년)을 보여 줍니다.</p>
      {error && <div className="msg error">{error}</div>}
      <RecordTable<P>
        cols={COLS}
        rows={data ?? []}
        editable={isStaff}
        addLabel="업체 추가"
        blank={() => ({ code: nextCode(data ?? []) })}
        onSave={async (row, isNew) => {
          const { id, archived_at, ...rest } = row
          void archived_at
          const r = isNew
            ? await supabase.from('partners').insert(rest)
            : await supabase.from('partners').update(rest).eq('id', id!)
          if (r.error) return errText(r.error)
          await reload()
          return null
        }}
        onArchive={async (row, archive) => {
          const r = await supabase
            .from('partners')
            .update({ archived_at: archive ? new Date().toISOString() : null })
            .eq('id', row.id)
          if (r.error) return errText(r.error)
          await reload()
          return null
        }}
      />
    </div>
  )
}

function nextCode(rows: { code: string }[]) {
  const n = Math.max(0, ...rows.map((r) => Number(r.code.replace(/\D/g, '')) || 0)) + 1
  return `R${String(n).padStart(3, '0')}`
}
