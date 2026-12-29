import { buildBoryungWorkbook, downloadBlob } from '../lib/boryungExcel'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase, errText, defaultRxMonth, toMonthDate, fromMonthDate, won } from '../lib/supabase'
import { useLoad, q, loadClients, signedUrl, loadMonthSetting } from '../lib/data'
import { useAuth } from '../lib/auth'
import MonthPicker from '../components/MonthPicker'

interface Row {
  id: string
  maker: string
  insurance_code: string | null
  product_name: string
  total_qty: number
  days: number | null
  unit_price: number
  amount_image: number | null
  pay_type: string | null
  include: boolean
  stat_amount: number
  check_ok: boolean
  boryung_rate: number | null
  boryung_target: boolean
  photo_id: string | null
  archived_at: string | null
}

const blank = { maker: '보령', insurance_code: '', product_name: '', total_qty: '', days: '', unit_price: '', amount_image: '', pay_type: '급여' }
const PASTE_HELP = '제약사 · 보험코드 · 제품명 · 총투여량 · 일수 · 단가 · 총금액 순서로, 엑셀이나 판독 결과에서 여러 줄을 복사해 붙여 넣으세요.'

export default function StatEntry() {
  const { isStaff } = useAuth()
  const [params] = useSearchParams()
  const [ym, setYm] = useState(defaultRxMonth())
  const [clientId, setClientId] = useState('')
  const [photoId, setPhotoId] = useState(params.get('photo') ?? '')
  const [photoName, setPhotoName] = useState('')
  const [img, setImg] = useState<string | null>(null)
  const [rotate, setRotate] = useState(0)
  const [zoom, setZoom] = useState(100)
  const [form, setForm] = useState({ ...blank })
  const [paste, setPaste] = useState('')
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [showNonTarget, setShowNonTarget] = useState(false)
  const [skipNonTarget, setSkipNonTarget] = useState(true)
  const month = toMonthDate(ym)

  useEffect(() => {
    if (!photoId) return
    void (async () => {
      const { data } = await supabase.from('stat_photos').select('*').eq('id', photoId).maybeSingle()
      if (!data) return
      setYm(fromMonthDate(data.rx_month))
      setClientId(data.client_id)
      setPhotoName(data.file_name ?? '')
      setRotate(0)
      setZoom(100)
      setImg(await signedUrl('stat-photos', data.storage_path))
    })()
  }, [photoId])

  const base = useLoad(async () => {
    const clients = (await loadClients()).filter((c) => !c.archived_at)
    return { clients }
  })
  const photos = useLoad(async () => {
    if (!clientId) return []
    return q<{ id: string; file_name: string; status: string; storage_path: string }[]>(
      supabase.from('stat_photos').select('id, file_name, status, storage_path').eq('rx_month', month).eq('client_id', clientId).is('archived_at', null),
    )
  }, [clientId, month])
  const rows = useLoad(async () => {
    if (!clientId) return [] as Row[]
    return q<Row[]>(
      supabase.from('stat_rows_internal').select('*').eq('rx_month', month).eq('client_id', clientId).is('archived_at', null).order('created_at'),
    )
  }, [clientId, month])
  const setting = useLoad(() => loadMonthSetting(month), [month])

  const products = useLoad(async () => {
    const { data: vid } = await supabase.rpc('rate_version_for', { month })
    if (!vid) return new Map<string, string>()
    const ps = await q<{ insurance_code: string; name: string }[]>(
      supabase.from('products').select('insurance_code, name').eq('rate_version_id', vid as string),
    )
    return new Map(ps.map((p) => [p.insurance_code, p.name]))
  }, [month])

  const locked = setting.data?.stats_locked
  const totals = useMemo(() => {
    const live = rows.data ?? []
    return {
      all: live.filter((r) => r.include).reduce((s, r) => s + r.stat_amount, 0),
      boryung: live.filter((r) => r.include && r.boryung_target).reduce((s, r) => s + r.stat_amount, 0),
      bad: live.filter((r) => !r.check_ok).length,
    }
  }, [rows.data])

  function num(v: string) {
    const n = Number(String(v).replace(/[,\s원]/g, ''))
    return Number.isFinite(n) ? n : null
  }

  const isTarget = (f: typeof blank) =>
    ['보령', '보령바이오'].includes(f.maker.trim() || '보령') && Boolean(products.data?.has(f.insurance_code.replace(/\D/g, '')))

  async function addRows(all: (typeof blank)[]) {
    setErr('')
    setMsg('')
    const list = skipNonTarget ? all.filter(isTarget) : all
    const skipped = all.length - list.length
    if (!list.length) return setErr(`제출대상이 아닌 품목이라 넣지 않았습니다 (${skipped}줄). 넣으려면 '제출대상 아닌 품목은 넣지 않기'를 끄세요.`)
    const payload = list.map((f) => ({
      rx_month: month,
      client_id: clientId,
      photo_id: photoId || null,
      maker: f.maker.trim() || '보령',
      insurance_code: f.insurance_code.replace(/\D/g, '') || null,
      product_name: f.product_name.trim() || products.data?.get(f.insurance_code.replace(/\D/g, '')) || '',
      total_qty: num(f.total_qty),
      days: num(f.days),
      unit_price: num(f.unit_price),
      amount_image: num(f.amount_image),
      pay_type: f.pay_type || null,
    }))
    const bad = payload.find((p) => !p.product_name || p.total_qty == null || p.unit_price == null)
    if (bad) return setErr('제품명(또는 보험코드), 총투여량, 단가는 꼭 필요합니다.')
    const { error } = await supabase.from('stat_rows').insert(payload)
    if (error) return setErr(errText(error))
    setMsg(`${payload.length}줄 입력했습니다.` + (skipped ? ` 제출대상이 아닌 ${skipped}줄은 넣지 않았습니다.` : ''))
    void rows.reload()
    if (photoId) await supabase.from('stat_photos').update({ status: '입력중' }).eq('id', photoId).eq('status', '대기')
  }

  function parsePaste() {
    const list = paste
      .split(/\r?\n/)
      .map((l) => l.split('\t'))
      .filter((c) => c.length >= 6 && c.some((x) => x.trim()))
      .map((c) => ({
        maker: c[0] ?? '',
        insurance_code: c[1] ?? '',
        product_name: c[2] ?? '',
        total_qty: c[3] ?? '',
        days: c[4] ?? '',
        unit_price: c[5] ?? '',
        amount_image: c[6] ?? '',
        pay_type: '급여',
      }))
    if (!list.length) return setErr('붙여 넣은 내용에서 줄을 찾지 못했습니다. ' + PASTE_HELP)
    void addRows(list).then(() => setPaste(''))
  }

  async function fixQtyByImageAmount(r: Row) {
    if (!r.amount_image || !r.unit_price) return
    const qty = Math.round((Number(r.amount_image) / Number(r.unit_price)) * 100) / 100
    const { error } = await supabase.from('stat_rows').update({ total_qty: qty }).eq('id', r.id)
    if (error) return setErr(errText(error))
    setMsg(`${r.product_name} 총투여량을 사진 총금액 기준(${qty})으로 보정했습니다.`)
    void rows.reload()
  }

  async function archive(r: Row) {
    if (!window.confirm('이 통계 줄을 삭제할까요?')) return
    const { error } = await supabase.from('stat_rows').update({ archived_at: new Date().toISOString() }).eq('id', r.id)
    if (error) setErr(errText(error))
    void rows.reload()
  }
  async function toggleInclude(r: Row) {
    const { error } = await supabase.from('stat_rows').update({ include: !r.include }).eq('id', r.id)
    if (error) setErr(errText(error))
    void rows.reload()
  }

  async function downloadBoryung() {
    const c = base.data?.clients.find((x) => x.id === clientId)
    const target = (rows.data ?? []).filter((r) => r.boryung_target && r.include)
    if (!c || !target.length) return setErr('이 거래처에는 보령 제출대상 줄이 없습니다.')
    const m = new Map<string, { insuranceCode: string; productName: string; qty: number; unitPrice: number }>()
    for (const r of target) {
      const k = `${r.insurance_code}|${r.unit_price}`
      const cur = m.get(k)
      if (cur) cur.qty += Number(r.total_qty)
      else
        m.set(k, {
          insuranceCode: r.insurance_code ?? '',
          productName: products.data?.get(r.insurance_code ?? '') ?? r.product_name,
          qty: Number(r.total_qty),
          unitPrice: Number(r.unit_price),
        })
    }
    const lines = [...m.values()].map((l) => ({ ...l, clientName: c.name, bizNo: c.biz_no, ownCode: c.boryung_own_code, rxType: c.rx_type }))
    downloadBlob(await buildBoryungWorkbook(ym, '원외', lines), `보령_${ym.slice(2, 4)}년${Number(ym.slice(5))}월_처방입력_${c.name}.xlsx`)
  }

  async function done() {
    if (!photoId) return
    await supabase.from('stat_photos').update({ status: '완료' }).eq('id', photoId)
    setMsg('이 파일을 입력 완료로 표시했습니다.')
    void photos.reload()
  }

  const isPdf = photoName.toLowerCase().endsWith('.pdf')

  return (
    <div>
      <h1>통계 입력 · 검수</h1>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="msg error">{err}</div>}
      {locked && <div className="msg error">{ym} 처방월은 확정되어 수정할 수 없습니다.</div>}
      <div className="row" style={{ marginBottom: 12 }}>
        <MonthPicker value={ym} onChange={(v) => { setYm(v); setPhotoId(''); setPhotoName(''); setImg(null) }} />
        <select value={clientId} onChange={(e) => { setClientId(e.target.value); setPhotoId(''); setPhotoName(''); setImg(null) }}>
          <option value="">거래처 선택</option>
          {base.data?.clients.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        {photos.data && photos.data.length > 0 && (
          <select
            value={photoId}
            onChange={async (e) => {
              setPhotoId(e.target.value)
              setRotate(0)
              setZoom(100)
              const p = photos.data!.find((x) => x.id === e.target.value)
              setPhotoName(p?.file_name ?? '')
              setImg(p ? await signedUrl('stat-photos', p.storage_path) : null)
            }}
          >
            <option value="">사진·PDF 선택</option>
            {photos.data.map((p) => (
              <option key={p.id} value={p.id}>{p.file_name} ({p.status})</option>
            ))}
          </select>
        )}
        {clientId && isStaff && (
          <button className="secondary" onClick={downloadBoryung}>이 거래처 보령 제출 엑셀</button>
        )}
        {photoId && isStaff && (
          <button className="secondary" onClick={done}>이 파일 입력 완료</button>
        )}
      </div>

      {clientId && (
        <div className={img ? 'split' : ''}>
          {img && (
            <div className="card">
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                <b>{isPdf ? '📄 PDF 뷰어' : '🖼 사진 뷰어'}</b>
                <div className="row">
                  {!isPdf && (
                    <>
                      <button className="secondary small" onClick={() => setRotate((r) => (r - 90) % 360)}>↺ 90°</button>
                      <button className="secondary small" onClick={() => setRotate((r) => (r + 90) % 360)}>↻ 90°</button>
                      <button className="secondary small" onClick={() => setZoom((z) => Math.max(60, z - 15))}>−</button>
                      <span className="muted">{zoom}%</span>
                      <button className="secondary small" onClick={() => setZoom((z) => Math.min(200, z + 15))}>+</button>
                    </>
                  )}
                  <a href={img} target="_blank" rel="noreferrer" style={{ fontSize: 13 }}>새 창</a>
                </div>
              </div>
              <div style={{ overflow: 'auto', background: '#f6f7f9', borderRadius: 10, padding: 8, textAlign: 'center' }}>
                {isPdf ? (
                  <iframe src={img} title={photoName} style={{ width: '100%', height: 520, border: 0, borderRadius: 8 }} />
                ) : (
                  <img src={img} alt="통계 사진" style={{ maxWidth: '100%', transform: `rotate(${rotate}deg) scale(${zoom / 100})`, transition: 'transform 0.2s' }} />
                )}
              </div>
            </div>
          )}
          <div>
            <div className="stats" style={{ marginBottom: 12 }}>
              <div className="stat">통계금액(정산포함)<b>{won(totals.all)}</b></div>
              <div className="stat">보령 제출대상<b>{won(totals.boryung)}</b></div>
              <div className="stat">금액 불일치<b className={totals.bad ? 'bad' : 'good'}>{totals.bad}줄</b></div>
            </div>

            {!locked && isStaff && (
              <div className="card">
                <div className="row">
                  <input placeholder="제약사" value={form.maker} onChange={(e) => setForm({ ...form, maker: e.target.value })} style={{ width: 80 }} />
                  <input
                    placeholder="보험코드"
                    value={form.insurance_code}
                    onChange={(e) => {
                      const code = e.target.value
                      const name = products.data?.get(code.replace(/\D/g, ''))
                      setForm({ ...form, insurance_code: code, product_name: name ?? form.product_name })
                    }}
                    style={{ width: 110 }}
                  />
                  <input placeholder="제품명" value={form.product_name} onChange={(e) => setForm({ ...form, product_name: e.target.value })} />
                  <input placeholder="총투여량" value={form.total_qty} onChange={(e) => setForm({ ...form, total_qty: e.target.value })} style={{ width: 80 }} />
                  <input placeholder="일수" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} style={{ width: 60 }} />
                  <input placeholder="단가" value={form.unit_price} onChange={(e) => setForm({ ...form, unit_price: e.target.value })} style={{ width: 80 }} />
                  <input placeholder="총금액(사진)" value={form.amount_image} onChange={(e) => setForm({ ...form, amount_image: e.target.value })} style={{ width: 100 }} />
                  <button onClick={() => addRows([form]).then(() => setForm({ ...blank, maker: form.maker }))}>추가</button>
                </div>
                <label className="row muted" style={{ marginTop: 8 }}>
                  <input type="checkbox" checked={skipNonTarget} onChange={(e) => setSkipNonTarget(e.target.checked)} />
                  제출대상 아닌 품목(타 제약사, 요율표에 없는 품목)은 넣지 않기
                </label>
                <details style={{ marginTop: 8 }}>
                  <summary>여러 줄 붙여넣기</summary>
                  <p className="muted">{PASTE_HELP}</p>
                  <textarea rows={5} style={{ width: '100%' }} value={paste} onChange={(e) => setPaste(e.target.value)} />
                  <button className="secondary" onClick={parsePaste}>붙여넣은 줄 입력</button>
                </details>
              </div>
            )}

            {(rows.data ?? []).some((r) => !r.boryung_target) && (
              <label className="row muted" style={{ marginBottom: 6 }}>
                <input type="checkbox" checked={showNonTarget} onChange={(e) => setShowNonTarget(e.target.checked)} />
                제출대상 아닌 품목 {(rows.data ?? []).filter((r) => !r.boryung_target).length}줄도 보기
              </label>
            )}
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>제약사</th>
                    <th>보험코드</th>
                    <th>제품명</th>
                    <th className="num">총투여량</th>
                    <th className="num">단가</th>
                    <th className="num">총금액(사진)</th>
                    <th className="num">통계금액</th>
                    <th>검수</th>
                    <th>제출대상</th>
                    <th>정산포함</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.data?.filter((r) => showNonTarget || r.boryung_target).map((r) => (
                    <tr key={r.id} style={r.check_ok ? undefined : { background: '#fff5f5' }}>
                      <td>{r.maker}</td>
                      <td>{r.insurance_code}</td>
                      <td>{r.product_name}</td>
                      <td className="num">{won(r.total_qty)}</td>
                      <td className="num">{won(r.unit_price)}</td>
                      <td className="num">{won(r.amount_image)}</td>
                      <td className="num">{won(r.stat_amount)}</td>
                      <td>
                        {r.check_ok ? (
                          <span className="good">OK</span>
                        ) : (
                          <span className="row">
                            <span className="bad">불일치</span>
                            {!locked && isStaff && r.amount_image && r.unit_price ? (
                              <button className="secondary small" onClick={() => fixQtyByImageAmount(r)}>보정</button>
                            ) : null}
                          </span>
                        )}
                      </td>
                      <td>{r.boryung_target ? (r.boryung_rate != null ? `Y (${r.boryung_rate}%)` : 'Y') : 'N'}</td>
                      <td>
                        <input type="checkbox" checked={r.include} disabled={locked || !isStaff} onChange={() => toggleInclude(r)} />
                      </td>
                      <td>
                        {!locked && isStaff && (
                          <button className="link" onClick={() => archive(r)}>삭제</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
