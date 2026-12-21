import ExcelJS from 'exceljs'

export interface SettlementLineForExcel {
  clientName: string
  maker: string
  productName: string
  unitPrice: number | null
  rate: number | null
  qty: number | null
  statAmount: number
  payAmount: number
  note: string | null
}

export interface SettlementForExcel {
  month: string // 처방월 YYYY-MM
  partnerName: string
  contactName: string | null
  payDue: string | null // YYYY-MM-DD
  statTotal: number
  payTotal: number
  invoiceLine: string
  lines: SettlementLineForExcel[]
  /** 제목 (없으면 "업체명 N월 정산서") */
  title?: string
  /** 담당자 줄 (없으면 "업체명(담당자명)") */
  ownerLabel?: string
  /** 시트 이름 (없으면 업체명) */
  sheetName?: string
}

// 유안메디 정산서 양식 (CSO_수수료_…xlsx) 그대로
const FONT = '맑은 고딕'
const TXT = 'FF262626'
const BLUE = 'FFDEEBF7' // 수수료지급 머리글
const GREY = 'FFF2F2F2' // 정산내역 머리글·소계
const ACC = '_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-'
const WON = '#,##0"원"'
const thin = { style: 'thin' as const }
const thick = { style: 'thick' as const, color: { argb: 'FFFF0000' } }
const box = { top: thin, bottom: thin, left: thin, right: thin }

/** 법인 표기 빼기: 주식회사 유안메디 → 유안메디 */
export const shortCorp = (n: string) =>
  n.replace(/\s*(주식회사|유한회사|\(주\)|㈜)\s*/g, ' ').replace(/\s+/g, ' ').trim()

const monthNo = (ym: string) => Number(ym.slice(5, 7))
function payParts(s: SettlementForExcel) {
  if (s.payDue) return { m: Number(s.payDue.slice(5, 7)), d: Number(s.payDue.slice(8, 10)) }
  const m = ((monthNo(s.month) + 1) % 12) + 1 // 처방월 + 2개월
  return { m, d: 20 }
}
const safeSheet = (n: string) => n.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || '정산서'

function addSheet(wb: ExcelJS.Workbook, s: SettlementForExcel, logoId: number | null) {
  let name = safeSheet(shortCorp(s.sheetName ?? s.partnerName))
  for (let i = 2; wb.getWorksheet(name); i++) name = safeSheet(`${s.sheetName ?? s.partnerName} ${i}`)
  const ws = wb.addWorksheet(name, {
    views: [{ showGridLines: false }],
    pageSetup: {
      paperSize: 9,
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 },
    },
  })
  ws.properties.defaultRowHeight = 18.6
  ws.columns = [2.5, 7.5, 25, 15, 25, 12.5, 12.5, 12.5, 12.5, 12.5, 12.5, 21.875, 2.5].map((width) => ({ width }))

  const rxM = `${monthNo(s.month)}월`
  const pay = payParts(s)
  const set = (
    addr: string,
    value: ExcelJS.CellValue,
    o: { size?: number; bold?: boolean; color?: string; fill?: string; h?: 'left' | 'center' | 'right'; fmt?: string } = {},
  ) => {
    const c = ws.getCell(addr)
    c.value = value
    c.font = { name: FONT, size: o.size ?? 11, bold: o.bold, color: o.color ? { argb: o.color } : undefined }
    if (o.fill) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: o.fill } }
    c.alignment = { vertical: 'middle', horizontal: o.h }
    if (o.fmt) c.numFmt = o.fmt
    return c
  }

  for (let r = 1; r <= 13; r++) ws.getRow(r).height = 22.15

  // 제목 · 담당자
  ws.mergeCells('B3:L3')
  set('B3', shortCorp(s.title ?? `${s.partnerName} ${pay.m}월 정산서`), { size: 14, h: 'center' })
  set('B4', `■ 담당자 : ${shortCorp(s.ownerLabel ?? `${s.partnerName}${s.contactName ? `(${s.contactName})` : ''}`)}`, { h: 'left' })

  // 수수료지급
  set('B6', '■ 수수료지급')
  set('E6', '★계산서발행금액', { color: 'FFFF0000', h: 'center' })
  ;['월', '통계', '지급예정일', '지급수수료'].forEach((h, i) => {
    const c = set(`${'BCDE'[i]}7`, h, { fill: BLUE, h: 'center' })
    c.border = i === 3 ? { top: thick, left: thick, right: thick } : { top: thin, left: thin, right: thin }
  })

  // 정산내역 머리글
  set('B13', '■ 정산내역')
  const head = ['월', '거래처', '제약사', '제품', '약가', '수수료율', '수량', '통계', '합계', '지급금액', '비고']
  head.forEach((h, i) => {
    const c = set(`${String.fromCharCode(66 + i)}14`, h, { size: 9, color: TXT, fill: GREY, h: 'center' })
    c.border = box
  })

  // 거래처별로 묶기 (처음 나온 순서)
  const groups = new Map<string, SettlementLineForExcel[]>()
  for (const l of s.lines) {
    const k = l.clientName || ''
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(l)
  }

  const cell = (r: number, col: string, v: ExcelJS.CellValue, h: 'left' | 'center' | 'right' | undefined, fmt: string, fill = 'FFFFFFFF') => {
    const c = set(`${col}${r}`, v, { size: 9, color: TXT, fill, h, fmt })
    c.border = box
    return c
  }
  let r = 15
  const subRows: number[] = []
  for (const lines of groups.values()) {
    const first = r
    for (const l of lines) {
      ws.getRow(r).height = 18.6
      const byFormula = l.unitPrice != null && l.qty != null && Math.round(l.unitPrice * l.qty) === Math.round(l.statAmount)
      const payByRate = l.rate != null && Math.round((l.statAmount * l.rate) / 100) === Math.round(l.payAmount)
      cell(r, 'B', rxM, 'center', ACC)
      cell(r, 'C', l.clientName, 'left', ACC)
      cell(r, 'D', l.maker, 'center', ACC)
      cell(r, 'E', l.productName, 'left', ACC)
      cell(r, 'F', l.unitPrice, 'right', ACC)
      cell(r, 'G', l.rate, 'center', 'General')
      cell(r, 'H', l.qty, 'right', ACC)
      cell(r, 'I', byFormula ? { formula: `F${r}*H${r}`, result: l.statAmount } : l.statAmount, 'right', ACC)
      cell(r, 'J', payByRate ? { formula: `ROUND(G${r}*I${r}/100,0)`, result: l.payAmount } : l.payAmount, undefined, ACC)
      cell(r, 'K', { formula: `J${r}`, result: l.payAmount }, undefined, ACC)
      cell(r, 'L', l.note ?? (l.rate === 0 ? '인정기준' : ''), 'center', '0.00%')
      r++
    }
    // 거래처 소계 줄
    ws.getRow(r).height = 18.6
    const st = lines.reduce((a, l) => a + l.statAmount, 0)
    const pt = lines.reduce((a, l) => a + l.payAmount, 0)
    ;['B', 'C', 'D', 'E', 'F', 'G', 'H'].forEach((c) => cell(r, c, null, 'center', ACC, GREY))
    cell(r, 'I', { formula: `SUM(I${first}:I${r - 1})`, result: st }, 'right', ACC, GREY)
    cell(r, 'J', { formula: `SUM(J${first}:J${r - 1})`, result: pt }, 'right', ACC, GREY)
    cell(r, 'K', { formula: `SUM(K${first}:K${r - 1})`, result: pt }, 'right', ACC, GREY)
    cell(r, 'L', { formula: `IF(I${r}=0,0,K${r}/I${r})`, result: st ? pt / st : 0 }, 'center', '0.00%', GREY)
    subRows.push(r)
    r++
  }

  // 계
  const total = r
  ws.getRow(total).height = 18.6
  ws.mergeCells(`B${total}:E${total}`)
  cell(total, 'B', '계', 'center', '@')
  ;['C', 'D', 'E'].forEach((c) => (ws.getCell(`${c}${total}`).border = box))
  ;['F', 'G', 'H'].forEach((c) => cell(total, c, null, 'right', ACC))
  const sum = (col: string) => (subRows.length ? subRows.map((x) => `${col}${x}`).join('+') : '0')
  cell(total, 'I', { formula: sum('I'), result: s.statTotal }, 'right', ACC)
  cell(total, 'J', { formula: sum('J'), result: s.payTotal }, 'right', ACC)
  cell(total, 'K', { formula: sum('K'), result: s.payTotal }, 'right', ACC)
  cell(total, 'L', { formula: `IF(I${total}=0,0,K${total}/I${total})`, result: s.statTotal ? s.payTotal / s.statTotal : 0 }, 'center', '0.00%')

  // 수수료지급 값 (정산내역 합계를 끌어옴)
  const v8 = (addr: string, value: ExcelJS.CellValue, fmt: string, b: Partial<ExcelJS.Borders>) => {
    const c = set(addr, value, { h: 'center', fmt })
    c.border = b
  }
  v8('B8', rxM, ACC, { bottom: thin, left: thin, right: thin })
  v8('C8', { formula: `I${total}`, result: s.statTotal }, WON, { bottom: thin, left: thin, right: thin })
  v8('D8', `${pay.m}월 ${pay.d}일`, 'General', { bottom: thin, left: thin })
  v8('E8', { formula: `K${total}`, result: s.payTotal }, WON, { bottom: thick, left: thick, right: thick })
  set('B9', s.invoiceLine.replace(/ \/ ([^/]+) \/ /, (_m, n: string) => ` / ${shortCorp(n)} / `), { size: 9 })

  // 바깥 테두리 두 칸: 1~11행, 12~(계+2)행
  const last = total + 2
  const frame = (top: number, bottom: number) => {
    for (let rr = top; rr <= bottom; rr++) {
      for (let c = 1; c <= 13; c++) {
        const x = ws.getRow(rr).getCell(c)
        const b: Partial<ExcelJS.Borders> = { ...(x.border ?? {}) }
        if (rr === top) b.top = thin
        if (rr === bottom) b.bottom = thin
        if (c === 1) b.left = thin
        if (c === 13) b.right = thin
        if (rr === top || rr === bottom || c === 1 || c === 13) x.border = b
      }
    }
  }
  frame(1, 11)
  // 오른쪽 위 UANMEDI 로고 (양식과 같은 자리)
  if (logoId != null) ws.addImage(logoId, { tl: { col: 10.38, row: 1.1 }, ext: { width: 244, height: 69 }, editAs: 'oneCell' })
  frame(12, last)
  ws.pageSetup.printArea = `A1:M${last}`
}

async function loadLogo(): Promise<ArrayBuffer | null> {
  try {
    const r = await fetch('/excel-logo.png')
    return r.ok ? await r.arrayBuffer() : null
  } catch {
    return null
  }
}

/** 정산서 엑셀 (유안메디 양식). 여러 개를 주면 시트를 나눠서 한 파일로 */
export async function buildSettlementWorkbook(s: SettlementForExcel | SettlementForExcel[]) {
  const wb = new ExcelJS.Workbook()
  const logo = await loadLogo()
  const logoId = logo ? wb.addImage({ buffer: logo, extension: 'png' }) : null
  for (const x of Array.isArray(s) ? s : [s]) addSheet(wb, x, logoId)
  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

/** 파일 이름: CSO_수수료_업체명_YYYY_M월.xlsx (지급월 기준, 유안메디 양식 이름) */
export function settlementFileName(who: string, rxMonth: string, payDue: string | null) {
  let y = Number(rxMonth.slice(0, 4))
  let m = Number(rxMonth.slice(5, 7)) + 2
  if (payDue) {
    y = Number(payDue.slice(0, 4))
    m = Number(payDue.slice(5, 7))
  } else if (m > 12) {
    y += 1
    m -= 12
  }
  return `CSO_수수료_${shortCorp(who).replace(/[\\/:*?"<>|\s()]/g, '')}_${y}_${m}월.xlsx`
}
