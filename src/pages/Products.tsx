import { useEffect, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, errText, won } from '../lib/supabase'
import { useLoad, q, safeKey } from '../lib/data'
import { parseRateSheet, diffRates, type RateItem, type RateDiff } from '../lib/rateSheet'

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
  class2: string | null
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
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')

  const versions = useLoad(() =>
    q<Version[]>(supabase.from('rate_versions').select('*').not('applied_at', 'is', null).order('effective_from', { ascending: false })),
  )
  useEffect(() => {
    if (!versionId && versions.data?.length) setVersionId(versions.data[0].id)
  }, [versions.data, versionId])

  const products = useLoad(async () => {
    if (!versionId) return { list: [] as Product[], rates: new Map<string, number>() }
    const list = await q<Product[]>(supabase.from('products').select('*').eq('rate_version_id', versionId).order('name'))
    const rates = new Map<string, number>()
    if (isStaff) {
      const r = await q<{ insurance_code: string; boryung_rate: number }[]>(
        supabase.from('product_rates_internal').select('insurance_code, boryung_rate').eq('rate_version_id', versionId),
      )
      r.forEach((x) => rates.set(x.insurance_code, x.boryung_rate))
    }
    return { list, rates }
  }, [versionId, isStaff])

  async function setDealerRate(p: Product, v: string) {
    const { error } = await supabase.from('products').update({ dealer_rate: v === '' ? null : Number(v) }).eq('id', p.id)
    if (error) setErr(errText(error))
    else void products.reload()
  }

  const list = (products.data?.list ?? []).filter(
    (p) => !search || p.name.includes(search) || p.insurance_code.includes(search) || (p.ingredient ?? '').toLowerCase().includes(search.toLowerCase()),
  )

  return (
    <div>
      <h1>제품 · 요율표</h1>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="msg error">{err}</div>}
      <div className="row" style={{ marginBottom: 12 }}>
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
        <input placeholder="제품명·코드·성분 검색" value={search} onChange={(e) => setSearch(e.target.value)} />
        <span className="muted">{list.length}개</span>
      </div>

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

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>제품명</th>
              <th>성분/함량</th>
              <th>분류</th>
              <th>포장</th>
              <th className="num">기준가</th>
              <th>보험코드</th>
              <th>재고/입고</th>
              {isStaff && <th className="num">보령 요율(%) · 내부</th>}
              <th className="num">딜러 요율(%)</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td className="muted">{p.ingredient}</td>
                <td>{p.class2}</td>
                <td>{p.pack}</td>
                <td className="num">{won(p.base_price)}</td>
                <td>{p.insurance_code}</td>
                <td className={/품절|중단/.test(p.stock ?? '') ? 'bad' : ''}>{p.stock}</td>
                {isStaff && <td className="num">{products.data?.rates.get(p.insurance_code) ?? ''}</td>}
                <td className="num">
                  {isAdmin ? (
                    <input
                      type="number"
                      defaultValue={p.dealer_rate ?? ''}
                      style={{ width: 70, textAlign: 'right' }}
                      onBlur={(e) => e.target.value !== String(p.dealer_rate ?? '') && setDealerRate(p, e.target.value)}
                    />
                  ) : (
                    p.dealer_rate ?? ''
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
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
      // 이전 판의 딜러 요율·노출·섹션·메모는 그대로 이어받는다
      const carry = new Map<string, { dealer_rate: number | null; visible: boolean; section: string | null; dealer_note: string | null }>()
      if (prevVersionId) {
        const prev = await q<{ insurance_code: string; dealer_rate: number | null; visible: boolean; section: string | null; dealer_note: string | null }[]>(
          supabase.from('products').select('insurance_code, dealer_rate, visible, section, dealer_note').eq('rate_version_id', prevVersionId),
        )
        prev.forEach((p) => carry.set(p.insurance_code, p))
      }
      const prods = items.map(({ boryung_rate, ...it }) => {
        void boryung_rate
        const c = carry.get(it.insurance_code)
        return {
          ...it,
          rate_version_id: v.id,
          dealer_rate: c?.dealer_rate ?? null,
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
      onDone(`${version} 요율표를 적용했습니다 (${items.length}개 품목, 처방월 ${effective}부터). 이전 판은 그대로 남아 있습니다.`)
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
      <span className="muted"> · 보령에서 받은 요율표 엑셀을 올리면 지난 판과 비교해 보여 드립니다.</span>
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
