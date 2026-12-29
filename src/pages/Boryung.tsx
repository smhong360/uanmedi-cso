import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, defaultRxMonth, toMonthDate, won, errText } from '../lib/supabase'
import { useLoad, q, loadPartners, safeKey, signedUrl, loadMonthSetting, daysUntil } from '../lib/data'
import MonthPicker from '../components/MonthPicker'
import { buildBoryungWorkbook, downloadBlob, type UploadLine } from '../lib/boryungExcel'
import { resultClass, type Reply } from './Filtering'

interface StatRow {
  id: string
  client_id: string
  client_name: string
  partner_id: string | null
  insurance_code: string | null
  product_name: string
  total_qty: number
  unit_price: number
  stat_amount: number
  include: boolean
  boryung_target: boolean
  boryung_rate: number | null
}

interface ClientInfo {
  id: string
  name: string
  biz_no: string
  boryung_own_code: string | null
  rx_type: string | null
  closed_type: string | null
}

interface Submission {
  id: string
  seq: number
  qty_column: string
  submitted_on: string
  row_count: number
  total_amount: number
  note: string | null
  file_id: string | null
  archived_at: string | null
}

/** 일부 품목 불가: 불가품목 이름이 제품명에 들어 있으면 표시 */
function blockedHit(product: string, blocked: string | null) {
  if (!blocked) return false
  return blocked
    .split(/[,/·]/)
    .map((b) => b.trim().replace(/정$|캡슐$|주$/, ''))
    .filter((b) => b.length >= 2)
    .some((b) => product.replace(/\s/g, '').includes(b.replace(/\s/g, '')))
}

export default function Boryung() {
  const { isStaff, isAdmin } = useAuth()
  const [ym, setYm] = useState(defaultRxMonth())
  const month = toMonthDate(ym)
  const [qtyColumn, setQtyColumn] = useState<'원내' | '원외'>('원외')
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [includeSubmitted, setIncludeSubmitted] = useState(false)
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const data = useLoad(async () => {
    const [rows, clients, latest, submitted, subs, partners] = await Promise.all([
      q<StatRow[]>(
        supabase
          .from('stat_rows_internal')
          .select('id, client_id, client_name, partner_id, insurance_code, product_name, total_qty, unit_price, stat_amount, include, boryung_target, boryung_rate')
          .eq('rx_month', month)
          .is('archived_at', null)
          .order('client_name'),
      ),
      q<ClientInfo[]>(supabase.from('clients').select('id, name, biz_no, boryung_own_code, rx_type, closed_type')),
      q<Reply[]>(supabase.from('filtering_latest').select('*')),
      q<{ stat_row_id: string; last_submitted_on: string }[]>(
        supabase.from('stat_rows_submission').select('stat_row_id, last_submitted_on'),
      ),
      q<Submission[]>(supabase.from('boryung_submissions').select('*').eq('rx_month', month).order('seq')),
      loadPartners(true),
    ])
    const setting = await loadMonthSetting(month)
    const { data: vid } = await supabase.rpc('rate_version_for', { month })
    const products = vid
      ? await q<{ insurance_code: string; name: string }[]>(
          supabase.from('products').select('insurance_code, name').eq('rate_version_id', vid as string),
        )
      : []
    return {
      rows,
      clients: new Map(clients.map((c) => [c.id, c])),
      filtering: new Map(latest.filter((f) => f.client_id).map((f) => [f.client_id!, f])),
      submitted: new Map(submitted.map((s) => [s.stat_row_id, s.last_submitted_on])),
      subs,
      partners: new Map(partners.map((p) => [p.id, p.name])),
      productName: new Map(products.map((p) => [p.insurance_code, p.name])),
      boryungDeadline: setting?.boryung_deadline ?? null,
    }
  }, [month])

  const d = data.data
  const targets = useMemo(() => (d?.rows ?? []).filter((r) => r.boryung_target && r.include), [d])
  const notTarget = useMemo(() => (d?.rows ?? []).filter((r) => !(r.boryung_target && r.include)), [d])

  const isOut = (r: StatRow) => excluded.has(r.id) || (!includeSubmitted && Boolean(d?.submitted.get(r.id)))
  const selected = targets.filter((r) => !isOut(r))

  // 거래처별 묶음
  const groups = useMemo(() => {
    const m = new Map<string, StatRow[]>()
    for (const r of targets) {
      if (!m.has(r.client_id)) m.set(r.client_id, [])
      m.get(r.client_id)!.push(r)
    }
    return [...m.entries()]
  }, [targets])

  // 담당업체별 합계 (선택된 줄)
  const byPartner = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of selected) {
      const k = r.partner_id ? d?.partners.get(r.partner_id) ?? '?' : '미배정'
      m.set(k, (m.get(k) ?? 0) + r.stat_amount)
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [selected, d])
  const total = selected.reduce((s, r) => s + r.stat_amount, 0)

  // 업로드 줄: 거래처 + 보험코드 + 단가 로 수량 합치기
  function uploadLines(): UploadLine[] {
    const m = new Map<string, UploadLine>()
    for (const r of selected) {
      const c = d!.clients.get(r.client_id)!
      const code = r.insurance_code ?? ''
      const k = `${r.client_id}|${code}|${r.unit_price}`
      const cur = m.get(k)
      if (cur) cur.qty += Number(r.total_qty)
      else
        m.set(k, {
          clientName: c.name,
          bizNo: c.biz_no,
          ownCode: c.boryung_own_code,
          rxType: c.rx_type,
          insuranceCode: code,
          productName: d!.productName.get(code) ?? r.product_name,
          qty: Number(r.total_qty),
          unitPrice: Number(r.unit_price),
        })
    }
    return [...m.values()]
  }

  const fileName = () => {
    const n = (d?.subs.filter((s) => !s.archived_at).length ?? 0) + 1
    return `보령_${ym.slice(2, 4)}년${Number(ym.slice(5))}월_처방입력_${n}차.xlsx`
  }

  async function download() {
    setMsg(null)
    if (!selected.length) return setMsg({ kind: 'error', text: '내려받을 줄이 없습니다.' })
    downloadBlob(await buildBoryungWorkbook(ym, qtyColumn, uploadLines()), fileName())
  }

  async function record() {
    setMsg(null)
    if (!selected.length) return setMsg({ kind: 'error', text: '기록할 줄이 없습니다.' })
    if (!window.confirm(`${selected.length}줄, ${won(total)}원을 보령에 올린 것으로 기록할까요?`)) return
    setBusy(true)
    try {
      const blob = await buildBoryungWorkbook(ym, qtyColumn, uploadLines())
      const path = `submissions/${ym}/${safeKey(fileName())}`
      const up = await supabase.storage.from('boryung-files').upload(path, blob)
      if (up.error) throw up.error
      const f = await supabase
        .from('boryung_files')
        .insert({ kind: '제출 파일', title: fileName(), storage_path: path, ref_month: month })
        .select('id')
        .single()
      if (f.error) throw f.error
      const r = await supabase.rpc('record_boryung_submission', {
        p_month: month,
        p_row_ids: selected.map((x) => x.id),
        p_qty_column: qtyColumn,
        p_note: note || null,
        p_file_id: (f.data as { id: string }).id,
      })
      if (r.error) throw r.error
      setNote('')
      setExcluded(new Set())
      await data.reload()
      setMsg({ kind: 'ok', text: '제출 기록을 남겼습니다. 딜러 화면의 제출현황에도 바로 보입니다.' })
    } catch (e) {
      setMsg({ kind: 'error', text: errText(e) })
    } finally {
      setBusy(false)
    }
  }

  async function openFile(fileId: string) {
    const f = await supabase.from('boryung_files').select('storage_path').eq('id', fileId).single()
    if (f.error) return window.alert(errText(f.error))
    const url = await signedUrl('boryung-files', (f.data as { storage_path: string }).storage_path)
    if (url) window.open(url, '_blank')
  }

  async function archiveSub(s: Submission) {
    const why = window.prompt('이 제출 기록을 삭제하는 이유를 적어 주세요.')
    if (!why) return
    const r = await supabase
      .from('boryung_submissions')
      .update({ archived_at: new Date().toISOString(), note: `${s.note ?? ''} [삭제: ${why}]`.trim() })
      .eq('id', s.id)
    if (r.error) return window.alert(errText(r.error))
    await data.reload()
  }

  function toggle(ids: string[], out: boolean) {
    setExcluded((s) => {
      const n = new Set(s)
      for (const id of ids) {
        if (out) n.add(id)
        else n.delete(id)
      }
      return n
    })
  }

  return (
    <div>
      <h1>보령 제출</h1>
      <p className="muted">
        통계에서 보령 제출대상(요율표에 있는 보령·보령바이오 품목)만 모아 보령 엑셀일괄등록 양식으로 만듭니다. 보령
        프로그램에 올린 뒤 <b>제출 기록 남기기</b>를 눌러 주세요.
      </p>
      <div className="row" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
        <MonthPicker
          value={ym}
          onChange={(v) => {
            setYm(v)
            setExcluded(new Set())
          }}
        />
        <label className="row">
          수량 칸
          <select value={qtyColumn} onChange={(e) => setQtyColumn(e.target.value as '원내' | '원외')}>
            <option>원외</option>
            <option>원내</option>
          </select>
        </label>
        <label className="row">
          <input type="checkbox" checked={includeSubmitted} onChange={(e) => setIncludeSubmitted(e.target.checked)} />
          이미 제출한 줄도 포함
        </label>
      </div>
      {data.error && <div className="msg error">{data.error}</div>}
      {d && (
        <div className={`msg ${d.boryungDeadline && daysUntil(d.boryungDeadline) <= 2 ? 'error' : ''}`}>
          보령 제출 마감:{' '}
          {d.boryungDeadline
            ? `${d.boryungDeadline} (${daysUntil(d.boryungDeadline) >= 0 ? `D-${daysUntil(d.boryungDeadline)}` : `${-daysUntil(d.boryungDeadline)}일 지남`})`
            : '아직 입력되지 않았어요. 마감·미제출처 메뉴에서 보령이 공지한 날짜를 넣어 주세요.'}
        </div>
      )}

      <div className="stats" style={{ marginBottom: 12 }}>
        <div className="stat">
          제출할 줄<b>{selected.length}줄</b>
        </div>
        <div className="stat">
          제출 금액<b>{won(total)}</b>
        </div>
        {byPartner.map(([k, v]) => (
          <div key={k} className="stat">
            {k}
            <b>{won(v)}</b>
          </div>
        ))}
      </div>

      {isStaff && (
        <div className="card row" style={{ flexWrap: 'wrap' }}>
          <button onClick={download}>엑셀 내려받기</button>
          <input placeholder="메모 (선택)" value={note} onChange={(e) => setNote(e.target.value)} style={{ minWidth: 220 }} />
          <button className="secondary" disabled={busy} onClick={record}>
            {busy ? '기록 중…' : '보령에 올렸어요 → 제출 기록 남기기'}
          </button>
          {msg && <div className={`msg ${msg.kind === 'error' ? 'error' : ''}`}>{msg.text}</div>}
        </div>
      )}

      {groups.length === 0 && <div className="msg">{ym} 처방월에 보령 제출대상 통계가 없습니다.</div>}
      {groups.map(([cid, rows]) => {
        const c = d!.clients.get(cid)
        const f = d!.filtering.get(cid)
        const ids = rows.map((r) => r.id)
        const allOut = rows.every(isOut)
        const sum = rows.filter((r) => !isOut(r)).reduce((s, r) => s + r.stat_amount, 0)
        return (
          <div key={cid} className="card">
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <label className="row">
                <input type="checkbox" checked={!allOut} onChange={(e) => toggle(ids, !e.target.checked)} />
                <b>{c?.name ?? rows[0].client_name}</b>
              </label>
              <span className="muted">
                {c?.biz_no} · 자체코드 {c?.boryung_own_code || '없음'} ·{' '}
                {rows[0].partner_id ? d!.partners.get(rows[0].partner_id) : '미배정'}
              </span>
              <span className={resultClass(f?.result)}>{f ? f.result : '필터링 미문의'}</span>
              {f?.result === '불가' && <span className="bad">보령 회신 '불가' 거래처입니다. 제외할지 확인하세요.</span>}
              {f?.result === '중복처-EDI 제출처 우선' && (
                <span className="warn">EDI 제출처 우선 거래처입니다. 보령에서 걸러질 수 있어요.</span>
              )}
              {f?.boryung_note && <span className="muted">{f.boryung_note}</span>}
              {c?.closed_type && <span className="badge bad">{c.closed_type}</span>}
              <span style={{ marginLeft: 'auto' }}>
                <b>{won(sum)}</b>
              </span>
            </div>
            <table style={{ marginTop: 8 }}>
              <thead>
                <tr>
                  <th />
                  <th>보험코드</th>
                  <th>제품명</th>
                  <th className="num">수량</th>
                  <th className="num">단가</th>
                  <th className="num">금액</th>
                  <th className="num">보령 요율</th>
                  <th>상태</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const sub = d!.submitted.get(r.id)
                  const blocked = f?.result === '거래가능(일부 품목 불가)' && blockedHit(r.product_name, f.blocked_items)
                  return (
                    <tr key={r.id} style={isOut(r) ? { opacity: 0.45 } : undefined}>
                      <td>
                        <input type="checkbox" checked={!isOut(r)} onChange={(e) => toggle([r.id], !e.target.checked)} />
                      </td>
                      <td>{r.insurance_code}</td>
                      <td>{d!.productName.get(r.insurance_code ?? '') ?? r.product_name}</td>
                      <td className="num">{won(r.total_qty)}</td>
                      <td className="num">{won(r.unit_price)}</td>
                      <td className="num">{won(r.stat_amount)}</td>
                      <td className="num">{r.boryung_rate ?? ''}</td>
                      <td>
                        {sub && <span className="badge good">제출 {sub}</span>}
                        {blocked && <span className="badge bad">불가품목</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )
      })}

      {notTarget.length > 0 && (
        <details className="card">
          <summary>
            제출대상이 아닌 줄 {notTarget.length}줄 (다른 제약사, 요율표에 없는 품목, 정산 제외)
          </summary>
          <table style={{ marginTop: 8 }}>
            <thead>
              <tr>
                <th>거래처</th>
                <th>제품명</th>
                <th>보험코드</th>
                <th className="num">금액</th>
                <th>이유</th>
              </tr>
            </thead>
            <tbody>
              {notTarget.map((r) => (
                <tr key={r.id}>
                  <td>{r.client_name}</td>
                  <td>{r.product_name}</td>
                  <td>{r.insurance_code}</td>
                  <td className="num">{won(r.stat_amount)}</td>
                  <td>{!r.include ? '정산 제외' : '요율표에 없음 / 타 제약사'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      <h2>{ym} 제출 기록</h2>
      {(d?.subs ?? []).length === 0 && <div className="msg">아직 제출 기록이 없습니다.</div>}
      {(d?.subs ?? []).length > 0 && (
        <table>
          <thead>
            <tr>
              <th>차수</th>
              <th>제출일</th>
              <th>수량 칸</th>
              <th className="num">줄</th>
              <th className="num">금액</th>
              <th>메모</th>
              <th>파일</th>
              {isAdmin && <th />}
            </tr>
          </thead>
          <tbody>
            {d!.subs.filter((s) => !s.archived_at).map((s) => (
              <tr key={s.id}>
                <td>{s.seq}차</td>
                <td>{s.submitted_on}</td>
                <td>{s.qty_column}</td>
                <td className="num">{s.row_count}</td>
                <td className="num">{won(s.total_amount)}</td>
                <td>{s.note}</td>
                <td>
                  {s.file_id ? (
                    <button className="link" onClick={() => openFile(s.file_id!)}>
                      내려받기
                    </button>
                  ) : (
                    <span className="muted">시트 시절 파일</span>
                  )}
                </td>
                {isAdmin && (
                  <td>
                    {!s.archived_at && (
                      <button className="secondary small" style={{ color: 'var(--bad)' }} onClick={() => archiveSub(s)}>
                        삭제
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
