import { useEffect, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, errText, won } from '../lib/supabase'
import { useLoad, q, safeKey } from '../lib/data'
import { parseRateSheet, diffRates, type RateItem, type RateDiff } from '../lib/rateSheet'
import { downloadBlob } from '../lib/boryungExcel'
import SettlePolicies, { type Policy } from './SettlePolicies'
import NoticeImages from '../components/NoticeImages'

// 딜러 제품리스트 페이지와 같은 안내 (나중에 화면에서 고칠 수 있게 옮길 수 있음)
const GUIDE = [
  '리스트는 매월 업데이트 됩니다.',
  '리스트에 없는 제조사는 문의해주세요.',
  '약품세팅 전, 통계제출 전 꼭! CODE조회 해주세요.',
  '약품세팅 전 품절, 생산중단 등의 이슈 문의하시면 유안메디에서 확인해드립니다.',
  '보령 통계 인정 최소금액은 거래처별 월 100,000원입니다 (미만은 소액처로 정산 제외, 신규처는 첫 3개월 예외).',
  '저희 유안메디는 성공적인 영업활동을 위해 개원, 노무 등 프로그램을 제공하고 있습니다. 문의주시면 자료 제공 및 컨설팅 해드리겠습니다. 감사합니다 :-)',
]
const CONTACT = { 문의: '010-2713-6419', 팩스: '031-794-7444' }
// 품절·입고 공지가 없을 때 보여줄 보령 안내 이미지 (public 폴더)
const STOCK_IMG = { src: '/stockout_notice.jpg', title: '품절 제품 입고 일정 안내 (보령, 2026.12.29)' }
const BROCHURE = 'https://drive.google.com/uc?export=download&id=1D6JTn-0rwwFfyKWb1xomLcTY3EFQoBvy'

type StockKey = 'ok' | 'wait' | 'out' | 'unk'
function stockOf(t: string | null): [StockKey, string] {
  const v = (t ?? '').trim()
  if (/생산\s*중단/.test(v)) return ['out', '생산중단']
  if (/규격\s*품절/.test(v)) return ['wait', '규격품절']
  if (/품절/.test(v)) return ['out', '품절']
  if (/예정/.test(v)) return ['wait', '입고예정']
  if (/정상/.test(v) || !v) return ['ok', '정상']
  return ['unk', '확인 필요']
}

interface Version {
  id: string
  version: string
  effective_from: string
  applied_at: string | null
}
interface Product {
  id: string
  insurance_code: string
  visible: boolean
  section: string | null
  maker: string | null
  class1: string | null
  class2: string | null
  class3: string | null
  form: string | null
  pay_type: string | null
  name: string
  ingredient: string | null
  pack: string | null
  base_price: number | null
  stock: string | null
  policy: string | null
  dealer_rate: number | null
  dealer_note: string | null
}

export default function Products() {
  const { isStaff, isAdmin } = useAuth()
  const [versionId, setVersionId] = useState('')
  const [search, setSearch] = useState('')
  const [stockF, setStockF] = useState<'' | StockKey>('')
  const [cat, setCat] = useState('')
  const [sec, setSec] = useState('')
  const [soOpen, setSoOpen] = useState(false)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [edit, setEdit] = useState<Product | null>(null)

  const versions = useLoad(() =>
    q<Version[]>(supabase.from('rate_versions').select('*').not('applied_at', 'is', null).order('effective_from', { ascending: false })),
  )
  useEffect(() => {
    if (!versionId && versions.data?.length) setVersionId(versions.data[0].id)
  }, [versions.data, versionId])

  const products = useLoad(async () => {
    if (!versionId) return { list: [] as Product[], rates: new Map<string, number>() }
    const list = await q<Product[]>(supabase.from('products').select('*').eq('rate_version_id', versionId).is('archived_at', null).order('name'))
    const rates = new Map<string, number>()
    // 보령 요율 (딜러 요율이 비면 이 값으로 정산)
    const r = await q<{ insurance_code: string; boryung_rate: number }[]>(
      supabase.from('product_rates_internal').select('insurance_code, boryung_rate').eq('rate_version_id', versionId),
    ).catch(() => [])
    r.forEach((x) => rates.set(x.insurance_code, Number(x.boryung_rate)))
    return { list, rates }
  }, [versionId])

  // 프로모션 조건 (요율·기간만, 보령 기본요율은 들어 있지 않음). 읽을 수 없으면 빈 목록
  const policies = useLoad(
    () =>
      q<Policy[]>(supabase.from('settle_policies').select('*').eq('active', true).is('archived_at', null).order('created_at')).catch(
        () => [] as Policy[],
      ),
    [],
  )
  /** 기본요율 = 딜러 요율, 비어 있으면 보령 요율 (정산과 같은 규칙) */
  function baseOf(p: Product): number | null {
    if (p.dealer_rate != null) return Number(p.dealer_rate)
    return products.data?.rates.get(p.insurance_code) ?? null
  }
  /** 품목의 프로모션: 고정 → 정책 요율 - 기본, 가산 → 정책 값 */
  function promoOf(p: Product) {
    const base = baseOf(p)
    const pol = (policies.data ?? []).find(
      (x) => (x.product_tag && x.product_tag === p.policy) || (x.product_codes ?? []).includes(p.insurance_code),
    )
    if (!pol || !pol.apply_dealer || base == null) return null
    const add = pol.rate_kind === '고정' ? pol.rate_value - base : pol.rate_value
    if (add <= 0) return null
    return { add, total: base + add, pol }
  }
  const pct = (v: number | null | undefined) => (v == null ? '' : `${Math.round(v * 100) / 100}%`)
  const ymd = (d: string) => d.slice(0, 7).replace('-', '.')
  const [showPolicies, setShowPolicies] = useState(false)


  async function toggleVisible(p: Product) {
    const { error } = await supabase.from('products').update({ visible: !p.visible }).eq('id', p.id)
    if (error) setErr(errText(error))
    else {
      setMsg(`${p.name} 딜러 노출을 '${!p.visible ? '공개' : '비노출'}'로 바꿨습니다.`)
      void products.reload()
    }
  }

  async function removeProduct(p: Product) {
    if (!window.confirm(`${p.name}을(를) 이 요율표에서 삭제할까요?`)) return
    const { error } = await supabase.from('products').update({ archived_at: new Date().toISOString() }).eq('id', p.id)
    if (error) setErr(errText(error))
    else {
      setMsg(`${p.name}을(를) 삭제했습니다.`)
      void products.reload()
    }
  }

  async function syncWithBoryung() {
    if (!versionId) return
    if (!window.confirm('이 요율표 판의 모든 딜러 요율을 보령 요율과 동일하게 맞출까요?')) return
    setErr('')
    const r = await supabase.rpc('sync_dealer_rates_from_boryung', { p_version_id: versionId, p_only_empty: false })
    if (r.error) return setErr(errText(r.error))
    setMsg(`보령 요율과 동일하게 ${r.data as number}개 품목의 딜러 요율을 맞췄습니다.`)
    void products.reload()
  }

  async function exportDealerExcel() {
    const ExcelJS = (await import('exceljs')).default
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('딜러용 요율표')
    ws.addRow(['제품명', '성분/함량', '분류', '포장', '기준가', '보험코드', '재고/입고', '요율(%)', '기본요율(%)', '프로모션(%)', '프로모션 내용', '안내 메모'])
    ws.getRow(1).font = { bold: true }
    list
      .filter((p) => p.visible)
      .forEach((p) =>
        ws.addRow([
          p.name,
          p.ingredient ?? '',
          p.class2 ?? '',
          p.pack ?? '',
          p.base_price ?? '',
          p.insurance_code,
          p.stock ?? '',
          baseOf(p) == null ? '' : promoOf(p)?.total ?? baseOf(p),
          baseOf(p) ?? '',
          promoOf(p)?.add ?? '',
          promoOf(p) ? p.policy ?? '' : '',
          p.dealer_note ?? '',
        ]),
      )
    const buf = await wb.xlsx.writeBuffer()
    const ver = versions.data?.find((v) => v.id === versionId)?.version ?? 'latest'
    downloadBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `유안메디_딜러용_요율표_${ver}.xlsx`)
  }

  const all = products.data?.list ?? []
  const secs = [...new Set(all.map((p) => p.section || '보령'))]
  const curSec = secs.includes(sec) ? sec : secs[0] ?? ''
  const inSec = all.filter((p) => (p.section || '보령') === curSec)
  const cats = [...new Set(inSec.map((p) => p.class1).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, 'ko'))
  const nq = search.trim().toLowerCase().replace(/\s+/g, '')
  const list = inSec.filter(
    (p) =>
      (!cat || p.class1 === cat) &&
      (!stockF || stockOf(p.stock)[0] === stockF) &&
      (!nq ||
        [p.name, p.ingredient, p.insurance_code, p.class1, p.class2, p.class3, p.maker]
          .join('|')
          .toLowerCase()
          .replace(/\s+/g, '')
          .includes(nq)),
  )
  const nStock = (k: StockKey) => inSec.filter((p) => stockOf(p.stock)[0] === k).length
  const curVer = versions.data?.find((v) => v.id === versionId)
  const upd = curVer ? `${curVer.effective_from.slice(0, 4)}. ${curVer.effective_from.slice(5, 7)}.` : ''

  // 품절·입고 안내: 공지 중 '품절·입고' 분류의 최신 글
  const soNotice = useLoad(async () => {
    const n = await q<{ id: string; title: string; body: string | null; created_at: string }[]>(
      supabase.from('notices').select('id, title, body, created_at').eq('category', '품절·입고').is('archived_at', null).order('created_at', { ascending: false }).limit(1),
    ).catch(() => [])
    if (!n.length) return null
    const files = await q<{ id: string; file_name: string; storage_path: string }[]>(
      supabase.from('notice_files').select('id, file_name, storage_path').eq('notice_id', n[0].id),
    ).catch(() => [])
    return { ...n[0], files }
  }, [])
  const company = useLoad(() => q<{ name: string; address: string | null }>(supabase.from('company').select('name, address').maybeSingle()).catch(() => null), [])

  return (
    <div className="plist">
      <header className="plist-top">
        <div className="plist-head">
          <div>
            {upd && <p className="plist-upd">UPDATE : {upd}</p>}
            <h1>[CSO] 제품리스트</h1>
            <p className="muted" style={{ margin: 0 }}>
              품절·입고 일정은 바뀔 수 있으니 처방 전 확인해 주세요.
            </p>
            <div className="plist-acts">
              <button className="plist-dl" onClick={exportDealerExcel}>
                엑셀 파일 다운로드 (.xlsx)
              </button>
              <a className="plist-dl" href={BROCHURE} target="_blank" rel="noreferrer">
                브로슈어 다운로드 (PDF)
              </a>
              <button className="plist-so" onClick={() => setSoOpen(true)}>
                품절·입고 일정 안내 보기
              </button>
            </div>
          </div>
          <div className="plist-read">
            <div>
              <b>{inSec.length}</b>
              <span>전체 품목</span>
            </div>
            <div className="a">
              <b>{nStock('wait')}</b>
              <span>입고예정·규격품절</span>
            </div>
            <div className="r">
              <b>{nStock('out')}</b>
              <span>품절·생산중단</span>
            </div>
          </div>
        </div>
        <div className="plist-info">
          <section className="plist-guide">
            <h2>CSO거래 가이드</h2>
            <ol>
              {GUIDE.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ol>
          </section>
          <address className="plist-contact">
            <b>{company.data?.name?.replace(/주식회사\s*|\(주\)\s*/g, '') || '유안메디'}</b>
            {company.data?.address && (
              <div>
                <span>주소</span>
                {company.data.address}
              </div>
            )}
            {Object.entries(CONTACT).map(([k, v]) => (
              <div key={k}>
                <span>{k}</span>
                {v}
              </div>
            ))}
          </address>
        </div>
      </header>

      {soOpen && !soNotice.data && (
        <div className="cf-modal-bg" onClick={() => setSoOpen(false)}>
          <div className="notice-pop" style={{ width: 760 }} onClick={(e) => e.stopPropagation()}>
            <div className="notice-pop-head">
              <span>{STOCK_IMG.title}</span>
              <button className="ghost" onClick={() => setSoOpen(false)}>
                닫기
              </button>
            </div>
            <div className="notice-pop-body">
              <img src={STOCK_IMG.src} alt={STOCK_IMG.title} style={{ width: '100%', display: 'block' }} />
            </div>
          </div>
        </div>
      )}
      {soOpen && soNotice.data && (
        <div className="cf-modal-bg" onClick={() => setSoOpen(false)}>
          <div className="notice-pop" style={{ width: 760 }} onClick={(e) => e.stopPropagation()}>
            <div className="notice-pop-head">
              <span>{soNotice.data.title}</span>
              <button className="ghost" onClick={() => setSoOpen(false)}>
                닫기
              </button>
            </div>
            <div className="notice-pop-body">
              {soNotice.data.body && <p style={{ whiteSpace: 'pre-wrap', marginTop: 0 }}>{soNotice.data.body}</p>}
              <NoticeImages files={soNotice.data.files} />
            </div>
          </div>
        </div>
      )}

      {msg && <div className="msg">{msg}</div>}
      {err && <div className="msg error">{err}</div>}

      {isStaff && (
        <div className="plist-admin">
          <label className="row">
            요율표 판
            <select value={versionId} onChange={(e) => setVersionId(e.target.value)}>
              {versions.data?.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.version} (처방월 {v.effective_from.slice(0, 7)}부터)
                </option>
              ))}
            </select>
          </label>
          {isAdmin && versionId && (
            <button className="secondary" onClick={syncWithBoryung}>
              딜러 요율을 보령 요율로 일괄 맞추기
            </button>
          )}
          <button className="secondary" onClick={() => setShowPolicies(!showPolicies)}>
            {showPolicies ? '프로모션·소액처 조건 닫기' : '프로모션·소액처 조건 보기/수정'}
          </button>
        </div>
      )}
      {isStaff && showPolicies && (
        <div className="card" style={{ marginBottom: 12 }}>
          <SettlePolicies embedded onChanged={() => void policies.reload()} />
        </div>
      )}
      {isAdmin && (
        <RateUpload
          prevVersionId={versions.data?.[0]?.id ?? null}
          onDone={(m) => {
            setMsg(m)
            setVersionId('')
            void versions.reload()
          }}
          onError={setErr}
        />
      )}

      {edit && (
        <ProductEditor
          p={edit}
          boryungRate={products.data?.rates.get(edit.insurance_code) ?? null}
          versionId={versionId}
          onClose={() => setEdit(null)}
          onSaved={(m) => {
            setEdit(null)
            setMsg(m)
            void products.reload()
          }}
        />
      )}

      <div className="plist-bar">
        {secs.length > 1 && (
          <div className="plist-chips" style={{ marginBottom: 8 }}>
            {secs.map((x) => (
              <button key={x} className={x === curSec ? 'on' : ''} onClick={() => (setSec(x), setCat(''))}>
                {x}
              </button>
            ))}
          </div>
        )}
        <div className="plist-filters">
          <input type="search" placeholder="제품명, 성분, 보험코드 검색" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">전체 분류</option>
            {cats.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <div className="plist-chips">
            {(
              [
                ['', '전체'],
                ['ok', '정상'],
                ['wait', '입고예정'],
                ['out', '품절·중단'],
              ] as const
            ).map(([k, l]) => (
              <button key={k} className={stockF === k ? 'on' : ''} onClick={() => setStockF(k)}>
                {l}
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="muted small" style={{ margin: '10px 0 6px' }}>
        {list.length}개 품목 표시
      </p>

      <div className="table-wrap">
        <table className="plist-table">
          <thead>
            <tr>
              <th>제품명</th>
              <th>분류</th>
              <th>제형 · 포장</th>
              <th className="num">기준가(원)</th>
              <th className="num">요율</th>
              <th className="num">기본요율</th>
              <th className="num">프로모션</th>
              <th>프로모션 내용</th>
              <th>보험코드</th>
              <th>재고</th>
              {isAdmin && <th>딜러 노출</th>}
              {isAdmin && <th />}
            </tr>
          </thead>
          <tbody>
            {list.map((p) => {
              const pr = promoOf(p)
              const base = baseOf(p)
              const [sk, sl] = stockOf(p.stock)
              const isNew = /신규|도입/.test(p.policy ?? '')
              return (
                <tr key={p.id} className={sk === 'out' ? 'off' : ''} style={!p.visible ? { opacity: 0.45 } : undefined}>
                  <td>
                    <b>{p.name}</b>
                    {isNew && <span className="plist-new">신규</span>}
                    <span className="plist-sub">{p.ingredient}</span>
                    {p.dealer_note && <span className="plist-memo">{p.dealer_note}</span>}
                  </td>
                  <td>
                    {p.class1}
                    <span className="plist-sub">{[p.class2, p.class3].filter(Boolean).join(' · ')}</span>
                  </td>
                  <td>
                    {p.form}
                    <span className="plist-sub">{[p.pack, p.pay_type].filter(Boolean).join(' · ')}</span>
                  </td>
                  <td className="num">{won(p.base_price)}</td>
                  <td className="num">
                    <b className="plist-rate">{base == null ? '-' : pct(pr ? pr.total : base)}</b>
                  </td>
                  <td className="num">{pct(base)}</td>
                  <td className="num">{pr ? <span className="plist-promo">+{pct(pr.add)}</span> : ''}</td>
                  <td title={pr ? pr.pol.name : undefined}>
                    {pr && (
                      <>
                        <span className="badge warn">{p.policy}</span>
                        <span className="plist-sub">
                          {pr.pol.target} · ~{ymd(pr.pol.benefit_until)}
                        </span>
                      </>
                    )}
                  </td>
                  <td className="num" style={{ whiteSpace: 'nowrap' }}>
                    {p.insurance_code}
                  </td>
                  <td>
                    <span className={`plist-st ${sk}`}>{sl}</span>
                    {sk !== 'ok' && p.stock && p.stock !== sl && <span className="plist-sub">{p.stock}</span>}
                  </td>
                  {isAdmin && (
                    <td>
                      <button className="secondary small" onClick={() => toggleVisible(p)}>
                        {p.visible ? '공개' : '비노출'}
                      </button>
                    </td>
                  )}
                  {isAdmin && (
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="secondary small" onClick={() => setEdit(p)}>
                        수정
                      </button>{' '}
                      <button className="secondary small" style={{ color: 'var(--bad)' }} onClick={() => removeProduct(p)}>
                        삭제
                      </button>
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
        {!list.length && <p className="muted" style={{ textAlign: 'center', padding: 30 }}>조건에 맞는 제품이 없습니다.</p>}
      </div>
    </div>
  )
}

function RateUpload({
  prevVersionId,
  onDone,
  onError,
}: {
  prevVersionId: string | null
  onDone: (m: string) => void
  onError: (e: string) => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [version, setVersion] = useState('')
  const [effective, setEffective] = useState('')
  const [items, setItems] = useState<RateItem[] | null>(null)
  const [diff, setDiff] = useState<RateDiff | null>(null)
  const [busy, setBusy] = useState(false)

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    if (!f) return
    try {
      const parsed = await parseRateSheet(await f.arrayBuffer())
      setFile(f)
      setItems(parsed.items)
      if (parsed.version) {
        setVersion(parsed.version)
        setEffective(parsed.version.slice(1, 8).replace('.', '-'))
      }
      let prev: { insurance_code: string; name: string; boryung_rate: number | null; stock: string | null }[] = []
      if (prevVersionId) {
        const [ps, rs] = await Promise.all([
          q<{ insurance_code: string; name: string; stock: string | null }[]>(
            supabase.from('products').select('insurance_code, name, stock').eq('rate_version_id', prevVersionId),
          ),
          q<{ insurance_code: string; boryung_rate: number }[]>(
            supabase.from('product_rates_internal').select('*').eq('rate_version_id', prevVersionId),
          ),
        ])
        const rm = new Map(rs.map((r) => [r.insurance_code, r.boryung_rate]))
        prev = ps.map((p) => ({ ...p, boryung_rate: rm.get(p.insurance_code) ?? null }))
      }
      setDiff(diffRates(parsed.items, prev))
    } catch (x) {
      onError(errText(x))
    }
  }

  async function apply() {
    if (!items || !file || !version || !effective) return
    setBusy(true)
    try {
      const path = `rates/${safeKey(file.name)}`
      const up = await supabase.storage.from('company-files').upload(path, file)
      if (up.error) throw up.error
      const v = await q<{ id: string }>(
        supabase
          .from('rate_versions')
          .insert({ version, effective_from: `${effective}-01`, received_on: new Date().toISOString().slice(0, 10), storage_path: path })
          .select('id')
          .single(),
      )
      const carry = new Map<string, { visible: boolean; section: string | null; dealer_note: string | null }>()
      if (prevVersionId) {
        const prev = await q<{ insurance_code: string; visible: boolean; section: string | null; dealer_note: string | null }[]>(
          supabase.from('products').select('insurance_code, visible, section, dealer_note').eq('rate_version_id', prevVersionId),
        )
        prev.forEach((p) => carry.set(p.insurance_code, p))
      }
      // 보령 요율과 딜러 요율은 동일하게 기본 반영
      const prods = items.map(({ boryung_rate, ...it }) => {
        const c = carry.get(it.insurance_code)
        return {
          ...it,
          rate_version_id: v.id,
          dealer_rate: boryung_rate,
          visible: c?.visible ?? true,
          section: c?.section ?? '보령',
          dealer_note: c?.dealer_note ?? null,
        }
      })
      await q(supabase.from('products').insert(prods))
      await q(
        supabase
          .from('product_rates_internal')
          .insert(items.map((it) => ({ rate_version_id: v.id, insurance_code: it.insurance_code, boryung_rate: it.boryung_rate }))),
      )
      const me = (await supabase.auth.getUser()).data.user?.id
      await q(supabase.from('rate_versions').update({ applied_at: new Date().toISOString(), applied_by: me }).eq('id', v.id))
      onDone(`${version} 요율표를 적용했습니다 (${items.length}개 품목, 보령·딜러 요율 동일 반영, 처방월 ${effective}부터).`)
      setItems(null)
      setDiff(null)
      setFile(null)
    } catch (x) {
      onError(errText(x))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card">
      <b>새 요율표 반영</b>
      <span className="muted"> · 보령 요율표 엑셀을 올리면 지난 판과 비교하고 보령·딜러 요율을 동일하게 반영합니다.</span>
      <div className="row" style={{ marginTop: 8 }}>
        <input type="file" accept=".xlsx" onChange={pick} />
        {items && (
          <>
            <label className="row">
              판 이름 <input value={version} onChange={(e) => setVersion(e.target.value)} style={{ width: 120 }} />
            </label>
            <label className="row">
              적용 처방월 <input type="month" value={effective} onChange={(e) => setEffective(e.target.value)} />
            </label>
          </>
        )}
      </div>
      {diff && items && (
        <div style={{ marginTop: 12 }}>
          <div>
            품목 {items.length}개 · 신규 <b>{diff.added.length}</b> · 제외 <b>{diff.removed.length}</b> · 요율 변경{' '}
            <b>{diff.rateChanged.length}</b> · 재고 변경 <b>{diff.stockChanged.length}</b>
          </div>
          <ul>
            {diff.added.map((x) => (
              <li key={'a' + x.insurance_code} className="good">
                신규: {x.name} ({x.insurance_code}) {x.boryung_rate}%
              </li>
            ))}
            {diff.removed.map((x) => (
              <li key={'r' + x.insurance_code} className="bad">
                제외: {x.name} ({x.insurance_code})
              </li>
            ))}
            {diff.rateChanged.map(({ item, before }) => (
              <li key={'c' + item.insurance_code} className="warn">
                요율: {item.name} {before}% → {item.boryung_rate}%
              </li>
            ))}
            {diff.stockChanged.map(({ item, before }) => (
              <li key={'s' + item.insurance_code}>
                재고: {item.name} {before || '-'} → {item.stock || '-'}
              </li>
            ))}
          </ul>
          <button disabled={busy || !version || !effective} onClick={apply}>
            이 요율표 적용
          </button>
        </div>
      )}
    </div>
  )
}

/** 제품 한 줄 수정 (관리자). 보령 요율은 내부 표에 따로 저장 */
function ProductEditor({
  p,
  boryungRate,
  versionId,
  onClose,
  onSaved,
}: {
  p: Product
  boryungRate: number | null
  versionId: string
  onClose: () => void
  onSaved: (m: string) => void
}) {
  const txt = ['name', 'ingredient', 'class2', 'pack', 'stock', 'policy', 'dealer_note'] as const
  const label: Record<string, string> = {
    name: '제품명',
    ingredient: '성분/함량',
    class2: '분류',
    pack: '포장',
    stock: '재고/입고',
    policy: '참고 사항(정책)',
    dealer_note: '딜러 안내 메모',
  }
  const [f, setF] = useState<Record<string, string>>({
    ...Object.fromEntries(txt.map((k) => [k, (p[k] as string | null) ?? ''])),
    base_price: p.base_price != null ? String(p.base_price) : '',
    dealer_rate: p.dealer_rate != null ? String(p.dealer_rate) : '',
    boryung_rate: boryungRate != null ? String(boryungRate) : '',
  })
  const [err, setErr] = useState('')
  const num = (v: string) => (v.trim() === '' ? null : Number(v.replace(/[^0-9.]/g, '')))

  async function save() {
    setErr('')
    if (!f.name.trim()) return setErr('제품명을 입력해 주세요.')
    try {
      await q(
        supabase
          .from('products')
          .update({
            ...Object.fromEntries(txt.map((k) => [k, f[k].trim() || null])),
            name: f.name.trim(),
            base_price: num(f.base_price),
            dealer_rate: num(f.dealer_rate),
          })
          .eq('id', p.id),
      )
      const br = num(f.boryung_rate)
      if (br !== boryungRate) {
        await q(
          supabase
            .from('product_rates_internal')
            .upsert({ rate_version_id: versionId, insurance_code: p.insurance_code, boryung_rate: br }),
        )
      }
      onSaved(`${f.name} 정보를 저장했습니다.`)
    } catch (e) {
      setErr(errText(e))
    }
  }

  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <b>
        {p.name} 수정 <span className="muted">· 보험코드 {p.insurance_code}</span>
      </b>
      <div className="edit-grid" style={{ marginTop: 10 }}>
        {txt.map((k) => (
          <label key={k}>
            {label[k]}
            <input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
          </label>
        ))}
        <label>
          기준가
          <input value={f.base_price} inputMode="numeric" onChange={(e) => setF({ ...f, base_price: e.target.value })} />
        </label>
        <label>
          딜러 요율(%)
          <input value={f.dealer_rate} inputMode="decimal" onChange={(e) => setF({ ...f, dealer_rate: e.target.value })} />
        </label>
        <label>
          보령 요율(%)
          <input value={f.boryung_rate} inputMode="decimal" onChange={(e) => setF({ ...f, boryung_rate: e.target.value })} />
        </label>
      </div>
      {err && <div className="msg error">{err}</div>}
      <div className="row" style={{ marginTop: 10 }}>
        <button onClick={save}>저장</button>
        <button className="secondary" onClick={onClose}>
          취소
        </button>
      </div>
    </div>
  )
}
