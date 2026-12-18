import { useEffect, useMemo, useRef, useState } from 'react'
import { X, Search, Paperclip } from 'lucide-react'
import { useAuth } from '../lib/auth'
import { supabase, errText, type Client } from '../lib/supabase'
import DatePicker from '../components/DatePicker'
import ColumnFilter, { passes, isActive, cmp, type ColFilter, type SortDir } from '../components/ColumnFilter'
import { downloadBlob } from '../lib/boryungExcel'
import { useLoad, loadClients, loadPartners, q, safeKey, signedUrl } from '../lib/data'

type C = Client & { memo?: string | null; has_file?: boolean }

// 보령 거래처수정 창과 같은 순서
const KINDS = ['제약회사', '도매상', '약국', '종합병원', '의원', '보건소', '의료기,시약', '기타', '병원', '현매', '상급종합병원', '요양병원', '치과병원', '치과의원', '조산원', '보건지소', '보건진료소', '한방병원', '한의원', '편의점', '보건의료원', '모자보건센타', '정신요양병원']
const BEDS = ['병상없음', '0~29병상', '30~99병상', '100~299병상', '300병상 이상']
const RX = ['처방(EDI)', '약국조제', '수기', '공급내역', '도매매출', '거래명세서', '기타']
const PAY = ['일반 거래처', '이관처']
const CLASS = ['없음', 'CSO', '로컬', '도매']
const DEPTS = ['일반의', '내과', '가정의학과', '소아청소년과', '정형외과', '재활의학과', '신경외과', '산부인과', '이비인후과', '피부과', '비뇨의학과', '안과', '외과', '신경과', '정신건강의학과', '마취통증의학과', '영상의학과']

const blank = (code: string): Partial<C> => ({
  code,
  kind: '의원',
  rx_type: '처방(EDI)',
  pay_type: '일반 거래처',
  client_class: '없음',
  bed_size: '병상없음',
})

export default function Clients() {
  const { isStaff, isDealer } = useAuth()
  // 보령 '거래처 관리'처럼 조건을 적고 조회(F1) 또는 Enter 로 찾아요
  const emptyQ = { name: '', biz: '', kind: '', rx: '', addr: '', own: '', partner: '', proof: '', note: '', archived: false }
  const [draft, setDraft] = useState(emptyQ)
  const [qry, setQry] = useState(emptyQ)
  const runSearch = () => setQry(draft)
  const dq = <K extends keyof typeof emptyQ>(k: K, v: (typeof emptyQ)[K]) => setDraft((x) => ({ ...x, [k]: v }))
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F1') {
        e.preventDefault()
        setQry(draftRef.current)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const draftRef = useRef(draft)
  draftRef.current = draft
  const [sel, setSel] = useState<Partial<C> | null>(null)
  const [colFilters, setColFilters] = useState<Record<string, ColFilter | undefined>>({})
  const [sortBy, setSortBy] = useState<{ h: string; dir: 'asc' | 'desc' } | null>(null)

  const { data, error, reload } = useLoad(async () => {
    const [clients, partners] = await Promise.all([loadClients(), loadPartners(true)])
    let notes: { client_id: string; memo: string | null }[] = []
    let fileRows: { client_id: string }[] = []
    let people: { id: string; name: string | null; login_id: string | null }[] = []
    if (!isDealer) {
      people = await q(supabase.from('profiles').select('id, name, login_id')).catch(() => [])
      notes = await q(supabase.from('client_notes').select('client_id, memo'))
      fileRows = await q(supabase.from('client_files').select('client_id').is('archived_at', null)).catch(() => [])
    }
    const memo = new Map(notes.map((n) => [n.client_id, n.memo]))
    const hasFile = new Set(fileRows.map((x) => x.client_id))
    return {
      clients: clients.map((c) => ({ ...c, memo: memo.get(c.id) ?? null, has_file: hasFile.has(c.id) })) as C[],
      partners,
      names: new Map(people.map((x) => [x.id, x.name || x.login_id || ''])),
    }
  }, [isDealer])
  const pname = useMemo(() => new Map((data?.partners ?? []).map((p) => [p.id, p.name])), [data])

  // 보령 거래처 관리 목록과 같은 순서 (없는 칸: SC코드 보류, 부서1~3·CSO업체·심평원지역코드·거래처타입·은행·계좌·E-mail)
  const dt = (v?: string | null) => (v ? v.slice(0, 16).replace('T', ' ') : '')
  const who = (id?: string | null) => (id ? (data?.names.get(id) ?? '') : '')
  type Col = { h: string; cls?: string; v: (c: C, i: number) => React.ReactNode; f?: (c: C) => string; t?: (c: C) => string }
  const s_ = (x?: string | null) => x ?? ''
  const cols: Col[] = [
    { h: '순번', cls: 'num', v: (_c, i) => i + 1 },
    { h: '코드', v: (c) => c.code, t: (c) => c.code },
    { h: '사업자번호', v: (c) => c.biz_no, t: (c) => c.biz_no },
    { h: '자체코드', v: (c) => c.boryung_own_code, t: (c) => s_(c.boryung_own_code) },
    {
      h: '거래처',
      cls: 'sticky-col',
      t: (c) => c.name,
      v: (c) => (
        <>
          <b>{c.name}</b>
          {c.closed_type && <span className="badge bad">{c.closed_type}</span>}
        </>
      ),
    },
    { h: '지급유형', v: (c) => c.pay_type, f: (c) => s_(c.pay_type) },
    { h: '처방시작월', v: (c) => c.rx_start_month?.slice(0, 7), f: (c) => s_(c.rx_start_month?.slice(0, 7)) },
    { h: '대표자명', v: (c) => c.ceo, t: (c) => s_(c.ceo) },
    { h: '거래처종류', v: (c) => c.kind, f: (c) => c.kind },
    { h: '허용 구분', v: (c) => c.allowed_type, f: (c) => s_(c.allowed_type) },
    { h: '허용 제조사/제품', v: (c) => c.allowed_products, f: (c) => s_(c.allowed_products) },
    ...(isDealer
      ? []
      : [
          {
            h: '담당업체',
            v: (c: C) => (c.partner_id ? pname.get(c.partner_id) : <span className="muted">미배정</span>),
            f: (c: C) => (c.partner_id ? (pname.get(c.partner_id) ?? '') : ''),
          },
        ]),
    { h: '도로명주소', v: (c) => c.address, f: (c) => s_(c.address) },
    { h: '상세주소', v: (c) => c.address_detail, t: (c) => s_(c.address_detail) },
    { h: '업태', v: (c) => c.biz_type, f: (c) => s_(c.biz_type) },
    { h: '종목', v: (c) => c.biz_item, f: (c) => s_(c.biz_item) },
    { h: '전화번호', v: (c) => c.phone, t: (c) => s_(c.phone) },
    { h: '팩스번호', v: (c) => c.fax, t: (c) => s_(c.fax) },
    { h: '우편번호', v: (c) => c.zipcode, t: (c) => s_(c.zipcode) },
    { h: '표시과목', v: (c) => c.department, f: (c) => s_(c.department) },
    { h: '병상규모', v: (c) => c.bed_size, f: (c) => s_(c.bed_size) },
    { h: '요양기관기호', v: (c) => c.care_no, t: (c) => s_(c.care_no) },
    { h: '처방/조제구분', v: (c) => c.rx_type, f: (c) => s_(c.rx_type) },
    { h: '거래시작일자', v: (c) => c.start_date, t: (c) => s_(c.start_date) },
    { h: '휴폐업구분', v: (c) => c.closed_type, f: (c) => s_(c.closed_type) },
    { h: '폐업일자', v: (c) => c.closed_on, f: (c) => s_(c.closed_on) },
    ...(isDealer ? [] : [{ h: '첨부파일', v: (c: C) => (c.has_file ? 'Y' : 'N'), t: (c: C) => (c.has_file ? 'Y' : 'N') }]),
    { h: '거래처구분', v: (c) => c.client_class, f: (c) => s_(c.client_class) },
    { h: '등록일시', v: (c) => dt(c.created_at), t: (c) => dt(c.created_at), f: (c) => s_(c.created_at?.slice(0, 10)) },
    ...(isDealer ? [] : [{ h: '등록자', v: (c: C) => who(c.created_by), f: (c: C) => who(c.created_by) }]),
    { h: '수정일시', v: (c) => dt(c.updated_at), t: (c) => dt(c.updated_at), f: (c) => s_(c.updated_at?.slice(0, 10)) },
    ...(isDealer ? [] : [{ h: '수정자', v: (c: C) => who(c.updated_by), f: (c: C) => who(c.updated_by) }]),
    { h: '사용여부', v: (c) => (c.archived_at ? <span className="badge bad">N</span> : 'Y'), t: (c) => (c.archived_at ? 'N' : 'Y') },
    { h: '비고', v: (c) => c.note, f: (c) => s_(c.note) },
  ]

  const has = (v: string | null | undefined, w: string) => !w.trim() || (v ?? '').toLowerCase().includes(w.trim().toLowerCase())
  const digits = (v: string) => v.replace(/\D/g, '')
  const rows = (data?.clients ?? []).filter(
    (c) =>
      (qry.archived || !c.archived_at) &&
      has(c.name, qry.name) &&
      (!qry.biz.trim() || digits(c.biz_no).includes(digits(qry.biz))) &&
      (!qry.kind || c.kind === qry.kind) &&
      (!qry.rx || c.rx_type === qry.rx) &&
      (has(c.address, qry.addr) || has(c.address_detail, qry.addr)) &&
      has(c.boryung_own_code, qry.own) &&
      (!qry.partner || c.partner_id === qry.partner || (qry.partner === 'none' && !c.partner_id)) &&
      (!qry.proof || (qry.proof === 'Y') === !!c.has_file) &&
      has(c.note, qry.note),
  )

  // 열 제목 필터: 위 조건으로 걸러진 목록에서 각 열의 값 목록을 보여주고, 모든 열 필터를 함께 적용
  const base = rows
  const filtered = base.filter((c) => cols.every((col) => !col.f || passes(colFilters[col.h], col.f(c))))
  // 정렬: 열 제목을 누르면 오름차순 → 내림차순 → 원래 순서. 빈 칸은 항상 아래로
  const sortCol = sortBy && cols.find((c) => c.h === sortBy.h)
  const sortKey = sortCol ? (sortCol.t ?? sortCol.f) : null
  if (sortBy && sortKey) {
    const k = sortKey
    filtered.sort((a, b) => {
      const x = k(a).trim()
      const y = k(b).trim()
      if (!x || !y) return x ? -1 : y ? 1 : 0
      return sortBy.dir === 'asc' ? cmp(x, y) : cmp(y, x)
    })
  }
  const setSort = (h: string, dir: SortDir) => setSortBy(dir ? { h, dir } : null)
  const cycleSort = (h: string) =>
    setSort(h, sortBy?.h !== h ? 'asc' : sortBy.dir === 'asc' ? 'desc' : null)
  const activeCount = Object.values(colFilters).filter(isActive).length

  // 지금 보이는 목록(조회 조건 + 열 필터)을 그대로 엑셀로 내려받아요
  async function exportExcel() {
    const ExcelJS = (await import('exceljs')).default
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('거래처 관리')
    const list = cols.filter((c) => c.h !== '순번')
    ws.addRow(['순번', ...list.map((c) => c.h)])
    filtered.forEach((c, i) => ws.addRow([i + 1, ...list.map((col) => (col.t ?? col.f ?? (() => ''))(c))]))
    const head = ws.getRow(1)
    head.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0039C8' } }
    head.alignment = { vertical: 'middle', horizontal: 'center' }
    ws.views = [{ state: 'frozen', xSplit: 5, ySplit: 1 }]
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: list.length + 1 } }
    ws.columns.forEach((col, i) => {
      let w = 6
      col.eachCell?.({ includeEmpty: false }, (cell) => {
        const t = String(cell.value ?? '')
        w = Math.max(w, [...t].reduce((n, ch) => n + (ch.charCodeAt(0) > 255 ? 2 : 1), 0) + 2)
      })
      col.width = Math.min(i === 0 ? 6 : w, 50)
    })
    const buf = await wb.xlsx.writeBuffer()
    const d = new Date()
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`
    downloadBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `거래처 관리_${stamp}.xlsx`)
  }

  return (
    <div>
      <div className="page-top" style={{ marginBottom: 16 }}>
        <h1>거래처 관리</h1>
        {isStaff && <button onClick={() => setSel(blank(nextCode(data?.clients ?? [])))}>+ 거래처 추가</button>}
      </div>
      {error && <div className="msg error">{error}</div>}
      <div className="search-box" onKeyDown={(e) => e.key === 'Enter' && runSearch()}>
        <div className="search-grid">
          <label>거래처명</label>
          <input value={draft.name} onChange={(e) => dq('name', e.target.value)} />
          <label>거래처종류</label>
          <select value={draft.kind} onChange={(e) => dq('kind', e.target.value)}>
            <option value="">전체</option>
            {KINDS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <label>주소</label>
          <input value={draft.addr} onChange={(e) => dq('addr', e.target.value)} />
          {!isDealer ? (
            <>
              <label>담당업체</label>
              <select value={draft.partner} onChange={(e) => dq('partner', e.target.value)}>
                <option value="">전체</option>
                <option value="none">미배정</option>
                {(data?.partners ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <label>증빙자료</label>
              <select value={draft.proof} onChange={(e) => dq('proof', e.target.value)}>
                <option value="">전체</option>
                <option value="Y">등록건</option>
                <option value="N">미등록건</option>
              </select>
            </>
          ) : (
            <>
              <span />
              <span />
              <span />
              <span />
            </>
          )}

          <label>사업자번호</label>
          <input value={draft.biz} onChange={(e) => dq('biz', e.target.value)} />
          <label>처방/조제구분</label>
          <select value={draft.rx} onChange={(e) => dq('rx', e.target.value)}>
            <option value="">전체</option>
            {RX.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <label>자체코드</label>
          <input value={draft.own} onChange={(e) => dq('own', e.target.value)} />
          <label>비고</label>
          <input value={draft.note} onChange={(e) => dq('note', e.target.value)} />
          <span />
          <label className="check-cell">
            <input type="checkbox" checked={draft.archived} onChange={(e) => dq('archived', e.target.checked)} />
            삭제건 포함 조회
          </label>
        </div>
        <div className="search-actions">
          <button onClick={runSearch} title="F1 또는 Enter">
            조회(F1)
          </button>
          <button className="secondary" onClick={exportExcel} disabled={filtered.length === 0}>
            Excel
          </button>
          <button
            className="link muted"
            onClick={() => {
              setDraft(emptyQ)
              setQry(emptyQ)
              setColFilters({})
              setSortBy(null)
            }}
          >
            조건 지우기
          </button>
        </div>
      </div>
      <div className="row" style={{ margin: '-4px 0 8px' }}>
        <span className="muted" style={{ marginLeft: 'auto' }}>
          {activeCount > 0 && (
            <button className="link" style={{ marginRight: 10 }} onClick={() => setColFilters({})}>
              열 필터 {activeCount}개 모두 지우기
            </button>
          )}
          {filtered.length}곳
        </span>
      </div>

      <div className={sel ? 'master-detail open' : 'master-detail'}>
        <div className="table-wrap list-scroll">
          <table className="wide-list">
            <thead>
              <tr>
                {cols.map((col) => (
                  <th key={col.h} className={col.cls}>
                    <span className="th-f">
                      {col.t || col.f ? (
                        <button type="button" className="th-sort" onClick={() => cycleSort(col.h)} title="눌러서 정렬">
                          {col.h}
                          {sortBy?.h === col.h && <span className="sort-arrow">{sortBy.dir === 'asc' ? '▲' : '▼'}</span>}
                        </button>
                      ) : (
                        col.h
                      )}
                      {col.f && (
                        <ColumnFilter
                          title={col.h}
                          values={base.map(col.f)}
                          filter={colFilters[col.h]}
                          onChange={(f) => setColFilters((x) => ({ ...x, [col.h]: f }))}
                          sort={sortBy?.h === col.h ? sortBy.dir : null}
                          onSort={(d) => setSort(col.h, d)}
                        />
                      )}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((c, i) => (
                <tr
                  key={c.id}
                  className={`clickable${sel?.id === c.id ? ' selected' : ''}${c.archived_at ? ' archived' : ''}`}
                  onClick={() => setSel(c)}
                >
                  {cols.map((col) => (
                    <td key={col.h} className={col.cls}>
                      {col.v(c, i)}
                    </td>
                  ))}
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={cols.length} className="muted">
                    거래처가 없어요.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {sel && (
          <ClientPanel
            key={sel.id ?? 'new'}
            c={sel}
            editable={isStaff}
            isDealer={isDealer}
            partners={data?.partners ?? []}
            onClose={() => setSel(null)}
            onSaved={async (id) => {
              await reload()
              const list = await loadClients()
              const c = list.find((x) => x.id === id)
              if (c) setSel({ ...c, memo: sel.memo })
            }}
          />
        )}
      </div>
    </div>
  )
}

/** 보령 '거래처수정' 화면처럼 오른쪽에 뜨는 수정 창 */
function ClientPanel(props: {
  c: Partial<C>
  editable: boolean
  isDealer: boolean
  partners: { id: string; name: string }[]
  onClose: () => void
  onSaved: (id: string) => Promise<void>
}) {
  const [f, setF] = useState<Partial<C>>(props.c)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const ro = !props.editable
  const isNew = !props.c.id

  const files = useLoad(async () => {
    if (!props.c.id || props.isDealer) return []
    return q<{ id: string; file_name: string; storage_path: string; uploaded_at: string }[]>(
      supabase.from('client_files').select('*').eq('client_id', props.c.id).is('archived_at', null).order('uploaded_at'),
    )
  }, [props.c.id])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [props])

  // 수정 창 아래쪽이 화면 밖이면 창 전체가 보이게 페이지를 올려요
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = panel.current
    if (!el) return
    const r = el.getBoundingClientRect()
    if (r.bottom > window.innerHeight) window.scrollBy({ top: Math.min(r.top - 76, r.bottom - window.innerHeight + 8), behavior: 'smooth' })
  }, [props.c.id])

  const set = <K extends keyof C>(k: K, v: C[K] | null) => setF((x) => ({ ...x, [k]: v }))
  const txt = (k: keyof C, opts: { required?: boolean; placeholder?: string; list?: string; type?: string } = {}) => (
    <span className="field-wrap">
      <input
        type={opts.type ?? 'text'}
        list={opts.list}
        readOnly={ro}
        placeholder={opts.placeholder}
        value={(f[k] as string | null | undefined) ?? ''}
        onChange={(e) => set(k, (e.target.value || null) as never)}
      />
      {opts.required && !ro && <i className="req">*</i>}
    </span>
  )
  const date = (k: keyof C, month = false) => (
    <DatePicker
      month={month}
      readOnly={ro}
      value={f[k] as string | null | undefined}
      onChange={(v) => set(k, v as never)}
    />
  )
  const sel = (k: keyof C, options: string[], allowEmpty = false) => (
    <select disabled={ro} value={(f[k] as string | null | undefined) ?? ''} onChange={(e) => set(k, (e.target.value || null) as never)}>
      {allowEmpty && <option value="">-</option>}
      {f[k] && !options.includes(f[k] as string) && <option>{f[k] as string}</option>}
      {options.map((o) => (
        <option key={o}>{o}</option>
      ))}
    </select>
  )

  function findAddress() {
    const run = () => {
      const w = window as unknown as { daum: { Postcode: new (o: unknown) => { open: () => void } } }
      new w.daum.Postcode({
        oncomplete: (d: { zonecode: string; roadAddress: string; address: string }) => {
          setF((x) => ({ ...x, zipcode: d.zonecode, address: d.roadAddress || d.address }))
        },
      }).open()
    }
    if ((window as unknown as { daum?: unknown }).daum) return run()
    const s = document.createElement('script')
    s.src = 'https://t1.daumcdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js'
    s.onload = run
    document.body.appendChild(s)
  }

  async function save() {
    setMsg(null)
    for (const [k, label] of [
      ['name', '거래처'],
      ['biz_no', '사업자번호'],
      ['kind', '거래처종류'],
    ] as const)
      if (!f[k]) return setMsg({ ok: false, text: `${label}을(를) 입력해 주세요.` })
    setBusy(true)
    try {
      // 목록 표시용 칸(첨부 여부, 등록·수정일시)은 저장하지 않아요
      const { id, archived_at, memo, created_at, updated_at, created_by, updated_by, has_file, ...rest } = f as C
      void [archived_at, created_at, updated_at, created_by, updated_by, has_file]
      if (rest.rx_start_month && rest.rx_start_month.length === 7) rest.rx_start_month = `${rest.rx_start_month}-01`
      const r = isNew
        ? await supabase.from('clients').insert(rest).select('id').single()
        : await supabase.from('clients').update(rest).eq('id', id!).select('id').single()
      if (r.error) throw r.error
      const cid = (r.data as { id: string }).id
      if (!props.isDealer && memo !== undefined) {
        const n = await supabase.from('client_notes').upsert({ client_id: cid, memo: memo ?? null, updated_at: new Date().toISOString() })
        if (n.error) throw n.error
      }
      await props.onSaved(cid)
      setMsg({ ok: true, text: '저장했습니다.' })
    } catch (e) {
      const t = errText(e)
      setMsg({ ok: false, text: t.includes('biz_no') ? '이미 등록된 사업자번호예요.' : t.includes('code') ? '이미 쓰는 코드예요.' : t })
    } finally {
      setBusy(false)
    }
  }

  async function archive(on: boolean) {
    if (on && !window.confirm(`${f.name}을(를) 삭제할까요? 목록과 미제출 확인에서 빠지고, 지난 통계·정산 기록은 그대로 남아요. '삭제건 포함 조회'로 다시 찾아 되살릴 수 있어요.`)) return
    const r = await supabase.from('clients').update({ archived_at: on ? new Date().toISOString() : null }).eq('id', props.c.id!)
    if (r.error) return setMsg({ ok: false, text: errText(r.error) })
    await props.onSaved(props.c.id!)
    setF((x) => ({ ...x, archived_at: on ? new Date().toISOString() : null }))
  }

  async function upload(file: File) {
    const path = `${props.c.id}/${safeKey(file.name)}`
    const up = await supabase.storage.from('client-files').upload(path, file)
    if (up.error) return setMsg({ ok: false, text: errText(up.error) })
    const ins = await supabase.from('client_files').insert({ client_id: props.c.id, file_name: file.name, storage_path: path })
    if (ins.error) return setMsg({ ok: false, text: errText(ins.error) })
    void files.reload()
  }
  async function openFile(path: string) {
    const u = await signedUrl('client-files', path)
    if (u) window.open(u, '_blank')
  }
  async function archiveFile(id: string) {
    if (!window.confirm('이 파일을 목록에서 뺄까요? (원본은 보관돼요)')) return
    await supabase.from('client_files').update({ archived_at: new Date().toISOString() }).eq('id', id)
    void files.reload()
  }

  return (
    <aside className="side-panel" ref={panel}>
      <div className="side-head">
        <b>
          {isNew ? '거래처 추가' : ro ? '거래처 정보' : '거래처 수정'}
          <span className="side-hint">Esc 닫기</span>
        </b>
        <button className="link" onClick={props.onClose} aria-label="닫기" style={{ color: '#fff' }}>
          <X size={18} />
        </button>
      </div>
      <div className="side-body">
        {f.archived_at && <div className="msg error">삭제된 거래처예요. 아래 '삭제 취소'로 되살릴 수 있어요.</div>}
        <div className="form4">
          <label>코드</label>
          {txt('code', { required: true })}
          <label>자체코드</label>
          {txt('boryung_own_code', { placeholder: '보령 자체코드' })}

          <label>사업자번호</label>
          {txt('biz_no', { required: true, placeholder: '000-00-00000' })}
          <label>요양기관기호</label>
          {txt('care_no')}

          <label>거래처</label>
          <div className="span3">{txt('name', { required: true })}</div>

          <label>대표자명</label>
          {txt('ceo')}
          <label>거래시작일자</label>
          {date('start_date')}

          <label>업태</label>
          {txt('biz_type')}
          <label>종목</label>
          {txt('biz_item')}

          <label>전화번호</label>
          {txt('phone', { placeholder: '02-000-0000' })}
          <label>팩스번호</label>
          {txt('fax')}

          <label>우편번호</label>
          <div className="row" style={{ flexWrap: 'nowrap', gap: 4 }}>
            {txt('zipcode')}
            {!ro && (
              <button type="button" className="secondary small icon" onClick={findAddress} title="주소 검색">
                <Search size={14} />
              </button>
            )}
          </div>
          <label>표시과목</label>
          {txt('department', { list: 'dept-list' })}

          <label>도로명주소</label>
          <div className="span3">{txt('address')}</div>
          <label>상세주소</label>
          <div className="span3">{txt('address_detail')}</div>

          <label>거래처종류</label>
          {sel('kind', KINDS)}
          <label>병상규모</label>
          {sel('bed_size', BEDS, true)}

          <label>담당업체</label>
          {props.isDealer ? (
            <input readOnly value={props.partners.find((p) => p.id === f.partner_id)?.name ?? ''} />
          ) : (
            <select disabled={ro} value={f.partner_id ?? ''} onChange={(e) => set('partner_id', e.target.value || null)}>
              <option value="">미배정</option>
              {props.partners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <label>처방 / 조제</label>
          {sel('rx_type', RX)}

          <label>휴폐업구분</label>
          {sel('closed_type', ['휴업', '폐업'], true)}
          <label>휴폐업일자</label>
          {date('closed_on')}

          <label>허용 구분</label>
          {txt('allowed_type', { list: 'allow-list' })}
          <label>허용 제조사</label>
          {txt('allowed_products', { placeholder: '예: 보령 카나브, 듀카브' })}

          <label>거래처구분</label>
          {sel('client_class', CLASS)}
          <label>지급유형</label>
          {sel('pay_type', PAY)}

          <label>처방시작월</label>
          {date('rx_start_month', true)}
          <label>비고</label>
          {txt('note')}

          {!props.isDealer && (
            <>
              <label>내부 메모</label>
              <input
                readOnly={ro}
                placeholder="딜러에게 안 보여요"
                value={f.memo ?? ''}
                onChange={(e) => setF((x) => ({ ...x, memo: e.target.value }))}
              />
              <label>첨부파일</label>
              <div className="file-cell">
                {isNew ? (
                  <span className="muted small">저장 후 올릴 수 있어요</span>
                ) : (
                  <>
                    {(files.data ?? []).map((x) => (
                      <div key={x.id} className="row file-row" title={x.file_name}>
                        <Paperclip size={13} />
                        <button className="link file-name" onClick={() => openFile(x.storage_path)}>
                          {x.file_name}
                        </button>
                        {!ro && (
                          <button className="link muted" onClick={() => archiveFile(x.id)}>
                            빼기
                          </button>
                        )}
                      </div>
                    ))}
                    {!ro && (
                      <label className="file-pick">
                        + 파일 올리기
                        <input type="file" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
                      </label>
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </div>
        <datalist id="allow-list">
          <option value="제조사" />
          <option value="제품" />
        </datalist>
        <datalist id="dept-list">{DEPTS.map((d) => <option key={d} value={d} />)}</datalist>


        {msg && <div className={`msg ${msg.ok ? '' : 'error'}`}>{msg.text}</div>}
      </div>
      {!ro && (
          <div className="row side-foot">
            <button disabled={busy} onClick={save}>
              {busy ? '저장 중…' : '저장'}
            </button>
            <button className="secondary" onClick={props.onClose}>
              닫기
            </button>
            {!isNew && (
              <button className="secondary" style={{ marginLeft: 'auto', color: f.archived_at ? undefined : 'var(--bad)' }} onClick={() => archive(!f.archived_at)}>
                {f.archived_at ? '삭제 취소' : '삭제'}
              </button>
            )}
          </div>
      )}
    </aside>
  )
}

function nextCode(rows: { code: string }[]) {
  const n = Math.max(0, ...rows.map((r) => Number(r.code.replace(/\D/g, '')) || 0)) + 1
  return `C${String(n).padStart(3, '0')}`
}
