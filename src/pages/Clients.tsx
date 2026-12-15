import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, errText, type Client } from '../lib/supabase'
import { useLoad, loadClients, loadPartners, q } from '../lib/data'
import RecordTable, { type Col } from '../components/RecordTable'

type C = Client & { memo?: string | null }

export default function Clients() {
  const { isStaff, isDealer } = useAuth()
  const [partnerFilter, setPartnerFilter] = useState('')
  const [search, setSearch] = useState('')

  const { data, error, reload } = useLoad(async () => {
    const [clients, partners] = await Promise.all([loadClients(), loadPartners(true)])
    let notes: { client_id: string; memo: string | null }[] = []
    if (!isDealer) notes = await q(supabase.from('client_notes').select('client_id, memo'))
    const memo = new Map(notes.map((n) => [n.client_id, n.memo]))
    return { clients: clients.map((c) => ({ ...c, memo: memo.get(c.id) ?? null })) as C[], partners }
  }, [isDealer])

  const partnerOpts = useMemo(
    () => (data?.partners ?? []).map((p) => ({ value: p.id, label: p.name })),
    [data],
  )

  const cols: Col<C>[] = [
    { key: 'code', label: '코드', required: true },
    { key: 'kind', label: '구분', type: 'select', required: true, options: ['의원', '병원', '기타'].map((v) => ({ value: v, label: v })) },
    { key: 'name', label: '거래처명', required: true },
    { key: 'ceo', label: '대표자' },
    { key: 'biz_no', label: '사업자번호', required: true },
    { key: 'address', label: '주소', hideInList: true },
    { key: 'department', label: '진료과' },
    { key: 'partner_id', label: '담당업체', type: 'select', options: partnerOpts },
    { key: 'boryung_own_code', label: '보령 자체코드' },
    ...(isDealer ? [] : [{ key: 'memo' as const, label: '내부 메모' }]),
  ]

  const rows = (data?.clients ?? []).filter(
    (c) =>
      (!partnerFilter || c.partner_id === partnerFilter || (partnerFilter === 'none' && !c.partner_id)) &&
      (!search || c.name.includes(search) || c.biz_no.includes(search)),
  )

  return (
    <div>
      <h1>거래처</h1>
      {error && <div className="msg error">{error}</div>}
      <div className="row" style={{ marginBottom: 12 }}>
        {!isDealer && (
          <select value={partnerFilter} onChange={(e) => setPartnerFilter(e.target.value)}>
            <option value="">전체 담당업체</option>
            <option value="none">미배정</option>
            {partnerOpts.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}
        <input placeholder="거래처명·사업자번호 검색" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <RecordTable<C>
        cols={cols}
        rows={rows}
        editable={isStaff}
        addLabel="거래처 추가"
        blank={() => ({ code: nextCode(data?.clients ?? []), kind: '의원' })}
        onSave={async (row, isNew) => {
          const { id, archived_at, memo, ...rest } = row
          void archived_at
          const r = isNew
            ? await supabase.from('clients').insert(rest).select('id').single()
            : await supabase.from('clients').update(rest).eq('id', id!).select('id').single()
          if (r.error) return errText(r.error)
          const cid = (r.data as { id: string }).id
          const n = await supabase
            .from('client_notes')
            .upsert({ client_id: cid, memo: memo ?? null, updated_at: new Date().toISOString() })
          if (n.error) return errText(n.error)
          await reload()
          return null
        }}
        onArchive={async (row, archive) => {
          const r = await supabase
            .from('clients')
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
  return `C${String(n).padStart(3, '0')}`
}
