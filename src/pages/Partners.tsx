import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, errText, type Partner } from '../lib/supabase'
import { useLoad, loadPartners, q, safeKey, signedUrl } from '../lib/data'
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

interface PartnerFile {
  id: string
  partner_id: string
  doc_kind: string
  storage_path: string
  file_name: string
  issued_on: string | null
  expires_on: string | null
  is_current: boolean
  uploaded_at: string
}

const DOC_KINDS = ['판촉영업자신고증', '사업자등록증', '통장사본', '재위탁통보서', '위수탁계약서', '신규교육이수증', '보수교육이수증', '기타'] as const

function eduInfo(p: P): { text: string; cls: string; days: number | null } {
  const base = p.edu_refresh_on || p.edu_new_on
  if (!base) return { text: '미이수', cls: 'bad', days: null }
  const d = new Date(`${base}T00:00:00`)
  d.setFullYear(d.getFullYear() + 1)
  const s = d.toISOString().slice(0, 10)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const days = Math.round((d.getTime() - today.getTime()) / 86400000)
  if (days < 0) return { text: `${s} (${-days}일 지남)`, cls: 'bad', days }
  if (days <= 30) return { text: `${s} (D-${days})`, cls: 'warn', days }
  if (days <= 60) return { text: `${s} (D-${days})`, cls: 'blue', days }
  return { text: s, cls: 'good', days }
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
  {
    key: 'edu_refresh_on',
    label: '다음 교육기한',
    type: 'date',
    render: (p) => {
      const e = eduInfo(p)
      return <span className={`badge ${e.cls}`}>{e.text}</span>
    },
  },
]

export default function Partners() {
  const { isStaff } = useAuth()
  const { data, error, reload } = useLoad(async () => {
    const [partners, files, notes] = await Promise.all([
      loadPartners(true) as Promise<P[]>,
      q<PartnerFile[]>(supabase.from('partner_files').select('*').is('archived_at', null).order('uploaded_at', { ascending: false })).catch(() => []),
      q<{ partner_id: string; memo: string | null }[]>(supabase.from('partner_notes').select('partner_id, memo')).catch(() => []),
    ])
    return {
      partners,
      files,
      notes: new Map(notes.map((n) => [n.partner_id, n.memo ?? ''])),
    }
  })

  const [selPartnerId, setSelPartnerId] = useState('')
  const [docKind, setDocKind] = useState<string>('보수교육이수증')
  const [issuedOn, setIssuedOn] = useState('')
  const [expiresOn, setExpiresOn] = useState('')
  const [memoDraft, setMemoDraft] = useState('')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  const activePartners = (data?.partners ?? []).filter((p) => !p.archived_at)
  const expiredCount = activePartners.filter((p) => {
    const d = eduInfo(p).days
    return d === null || d < 0
  }).length
  const soonCount = activePartners.filter((p) => {
    const d = eduInfo(p).days
    return d !== null && d >= 0 && d <= 30
  }).length

  const selPartner = activePartners.find((p) => p.id === selPartnerId) ?? null
  const selFiles = (data?.files ?? []).filter((f) => f.partner_id === selPartnerId)

  function pickPartner(id: string) {
    setSelPartnerId(id)
    setMemoDraft(data?.notes.get(id) ?? '')
    setMsg('')
    setErr('')
  }

  async function uploadPartnerFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    if (!f || !selPartner) return
    setErr('')
    const path = `${selPartner.id}/${safeKey(f.name)}`
    const up = await supabase.storage.from('partner-files').upload(path, f)
    if (up.error) return setErr(errText(up.error))
    const ins = await supabase.from('partner_files').insert({
      partner_id: selPartner.id,
      doc_kind: docKind,
      storage_path: path,
      file_name: f.name,
      issued_on: issuedOn || null,
      expires_on: expiresOn || null,
    })
    if (ins.error) return setErr(errText(ins.error))
    setMsg(`${selPartner.name} '${docKind}' 파일을 보관했습니다.`)
    e.target.value = ''
    void reload()
  }

  async function saveMemo() {
    if (!selPartner) return
    const r = await supabase.from('partner_notes').upsert({ partner_id: selPartner.id, memo: memoDraft, updated_at: new Date().toISOString() })
    if (r.error) return setErr(errText(r.error))
    setMsg(`${selPartner.name} 내부 전용 메모(partner_notes)를 저장했습니다.`)
    void reload()
  }

  async function copyComplianceNotice(p: P) {
    const e = eduInfo(p)
    const missing: string[] = []
    if (!p.doc_sales_report) missing.push('판촉영업자신고증')
    if (!p.doc_biz_reg) missing.push('사업자등록증')
    if (!p.doc_bankbook) missing.push('통장사본')
    if (!p.doc_resubcontract) missing.push('재위탁통보서')
    if (!p.doc_contract) missing.push('위수탁계약서')
    const txt = [
      `[유안메디] ${p.name} ${p.contact_name ?? ''} 담당자님, CSO 서류·교육 기한 안내드립니다.`,
      `• 교육 기한: ${e.text}`,
      missing.length ? `• 미제출 서류: ${missing.join(', ')}` : '• 필수 서류 5종 완비',
      '\n갱신된 이수증 또는 서류 사본을 카톡으로 보내 주시면 보관 처리해 드리겠습니다.',
    ].join('\n')
    await navigator.clipboard?.writeText(txt).catch(() => {})
    setMsg(`${p.name} 서류·교육 카톡 안내문을 복사했습니다.`)
  }

  return (
    <div>
      <div className="page-top" style={{ marginBottom: 14 }}>
        <div>
          <h1>담당업체 · 서류/교육 관리</h1>
          <div className="hint">교육 기한(최근 이수일 + 1년) 자동 경보, 서류 파일 보관함 및 내부 메모(partner_notes) 분리</div>
        </div>
        <div className="row">
          <span className="badge bad">교육 만료/미이수 {expiredCount}곳</span>
          <span className="badge warn">30일 이내 임박 {soonCount}곳</span>
        </div>
      </div>

      {msg && <div className="msg">{msg}</div>}
      {err && <div className="msg error">{err}</div>}
      {error && <div className="msg error">{error}</div>}

      {/* 서류 파일 보관함 + 내부 메모 패널 */}
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
          <div className="row">
            <b>업체별 서류 파일 · 내부 메모 관리</b>
            <select value={selPartnerId} onChange={(e) => pickPartner(e.target.value)}>
              <option value="">담당업체 선택</option>
              {activePartners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({eduInfo(p).text})
                </option>
              ))}
            </select>
          </div>
          {selPartner && (
            <button className="secondary small" onClick={() => copyComplianceNotice(selPartner)}>
              서류·교육 카톡 안내 복사
            </button>
          )}
        </div>

        {selPartner && (
          <div className="home-grid" style={{ marginTop: 8 }}>
            <div>
              <div className="row" style={{ marginBottom: 8 }}>
                <select value={docKind} onChange={(e) => setDocKind(e.target.value)}>
                  {DOC_KINDS.map((k) => <option key={k}>{k}</option>)}
                </select>
                <label className="row">발급일 <input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} /></label>
                <label className="row">만료일 <input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} /></label>
                {isStaff && (
                  <label className="secondary" style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid #d6e0fb', cursor: 'pointer', color: 'var(--brand)', fontWeight: 600 }}>
                    파일 올리기
                    <input type="file" style={{ display: 'none' }} onChange={uploadPartnerFile} />
                  </label>
                )}
              </div>
              {selFiles.length === 0 ? (
                <div className="muted">보관된 서류 파일이 없습니다.</div>
              ) : (
                <div style={{ display: 'grid', gap: 6 }}>
                  {selFiles.map((f) => (
                    <div key={f.id} className="row" style={{ justifyContent: 'space-between', padding: '6px 10px', background: '#f6f7f9', borderRadius: 8 }}>
                      <button
                        className="link"
                        onClick={async () => {
                          const url = await signedUrl('partner-files', f.storage_path)
                          if (url) window.open(url, '_blank')
                        }}
                      >
                        📎 [{f.doc_kind}] {f.file_name}
                      </button>
                      <span className="muted">
                        {f.expires_on ? `만료 ${f.expires_on}` : f.issued_on ? `발급 ${f.issued_on}` : f.uploaded_at.slice(0, 10)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <b>내부 전용 메모</b> <span className="muted">(딜러 API에서 완전 분리)</span>
              <textarea
                rows={4}
                style={{ width: '100%', marginTop: 6, marginBottom: 8 }}
                value={memoDraft}
                disabled={!isStaff}
                onChange={(e) => setMemoDraft(e.target.value)}
              />
              {isStaff && <button className="small" onClick={saveMemo}>내부 메모 저장</button>}
            </div>
          </div>
        )}
      </div>

      <RecordTable<P>
        cols={COLS}
        rows={data?.partners ?? []}
        editable={isStaff}
        addLabel="업체 추가"
        blank={() => ({ code: nextCode(data?.partners ?? []) })}
        onSave={async (row, isNew) => {
          const { id, archived_at, memo: _ignored, ...rest } = row
          void archived_at
          void _ignored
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
