import ExcelJS from 'exceljs'

/** 보령 요율표 한 줄 */
export interface RateItem {
  insurance_code: string
  maker: string
  class1: string
  class2: string
  class3: string
  name: string
  ingredient: string
  pay_type: string
  form: string
  pack: string
  base_price: number | null
  boryung_rate: number // %, 예: 50
  period: string
  policy: string
  stock: string
}

const HEAD: Record<string, keyof RateItem> = {
  '제조/수입': 'maker',
  'Class-1': 'class1',
  'Class-2': 'class2',
  'Class-3': 'class3',
  제품명: 'name',
  '성분/함량': 'ingredient',
  '전문/일반': 'pay_type',
  제형: 'form',
  '포장 단위': 'pack',
  기준가: 'base_price',
  코드: 'insurance_code',
  '수수료(%)': 'boryung_rate',
  기간: 'period',
  '참고 사항': 'policy',
  '재고 및 입고': 'stock',
}

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return ''
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((r) => r.text).join('')
    if ('result' in v) return String(v.result ?? '')
    if ('text' in v) return String(v.text)
    if (v instanceof Date) return v.toISOString().slice(0, 10)
  }
  return String(v).trim()
}

/** 보령 요율표 엑셀을 읽는다. 머리글 줄(코드, 수수료(%))을 찾아 그 아래 코드가 있는 줄만 가져온다. */
export async function parseRateSheet(buf: ArrayBuffer): Promise<{ version: string | null; items: RateItem[] }> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buf)
  const ws = wb.worksheets[0]
  let headRow = -1
  const colOf = new Map<keyof RateItem, number>()
  let version: string | null = null

  ws.eachRow({ includeEmpty: false }, (row, r) => {
    row.eachCell((cell) => {
      const t = cellText(cell.value)
      const m = t.match(/(\d{4})[.\-](\d{2})[.\-](\d{2})\s*기준/)
      if (m && !version) version = `v${m[1]}.${m[2]}.${m[3]}`
    })
    if (headRow > 0) return
    const texts = (row.values as ExcelJS.CellValue[]).map(cellText)
    if (texts.includes('코드') && texts.includes('수수료(%)')) {
      headRow = r
      texts.forEach((t, i) => {
        const k = HEAD[t]
        if (k) colOf.set(k, i)
      })
    }
  })
  if (headRow < 0) throw new Error('요율표에서 머리글(코드, 수수료(%))을 찾지 못했습니다.')

  const items: RateItem[] = []
  for (let r = headRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r)
    const get = (k: keyof RateItem) => cellText(row.getCell(colOf.get(k) ?? 0).value)
    const code = get('insurance_code').replace(/\D/g, '')
    if (!code) continue
    const rateRaw = Number(get('boryung_rate'))
    items.push({
      insurance_code: code,
      maker: get('maker'),
      class1: get('class1'),
      class2: get('class2'),
      class3: get('class3'),
      name: get('name'),
      ingredient: get('ingredient'),
      pay_type: get('pay_type'),
      form: get('form'),
      pack: get('pack'),
      base_price: Number(get('base_price')) || null,
      // 요율표는 0.5 = 50% 로 적혀 있다
      boryung_rate: rateRaw <= 1 ? Math.round(rateRaw * 1000) / 10 : rateRaw,
      period: get('period'),
      policy: get('policy'),
      stock: get('stock'),
    })
  }
  return { version, items }
}

export interface RateDiff {
  added: RateItem[]
  removed: { insurance_code: string; name: string }[]
  rateChanged: { item: RateItem; before: number }[]
  stockChanged: { item: RateItem; before: string }[]
}

export function diffRates(
  next: RateItem[],
  prev: { insurance_code: string; name: string; boryung_rate: number | null; stock: string | null }[],
): RateDiff {
  const p = new Map(prev.map((x) => [x.insurance_code, x]))
  const n = new Set(next.map((x) => x.insurance_code))
  return {
    added: next.filter((x) => !p.has(x.insurance_code)),
    removed: prev.filter((x) => !n.has(x.insurance_code)),
    rateChanged: next
      .filter((x) => p.has(x.insurance_code) && p.get(x.insurance_code)!.boryung_rate !== x.boryung_rate)
      .map((x) => ({ item: x, before: p.get(x.insurance_code)!.boryung_rate ?? 0 })),
    stockChanged: next
      .filter((x) => p.has(x.insurance_code) && (p.get(x.insurance_code)!.stock ?? '') !== x.stock)
      .map((x) => ({ item: x, before: p.get(x.insurance_code)!.stock ?? '' })),
  }
}
