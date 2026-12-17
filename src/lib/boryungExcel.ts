import ExcelJS from 'exceljs'

/** 보령 엑셀일괄등록(처방전) 표준 양식 13칸 */
export const BORYUNG_HEADERS = [
  '처방월',
  '정산월',
  '거래처명',
  '사업자번호',
  '자체코드(거래처)(사용시필수)',
  '보험코드 또는 자사코드(필수)',
  '제품명',
  '수량(원내)(필수)',
  '수량(원외)(필수)',
  '단가',
  '처방/조제',
  '처방전 비고',
  '처방전 상세 비고',
]

export interface UploadLine {
  clientName: string
  bizNo: string
  ownCode: string | null
  insuranceCode: string
  productName: string
  qty: number
  unitPrice: number
  rxType?: string | null
}

/** 처방월 다음 달 = 정산월 */
export function nextMonth(ym: string) {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(y, m, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

const asNumberIfDigits = (s: string | null) => (s && /^\d+$/.test(s) && !s.startsWith('0') ? Number(s) : s ?? null)

export async function buildBoryungWorkbook(ym: string, qtyColumn: '원내' | '원외', lines: UploadLine[]) {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Sheet1')
  ws.addRow(BORYUNG_HEADERS)
  ws.getRow(1).font = { bold: true }
  const settle = nextMonth(ym)
  for (const l of lines) {
    const qty = Math.round(l.qty * 1000) / 1000
    ws.addRow([
      ym,
      settle,
      l.clientName,
      l.bizNo,
      asNumberIfDigits(l.ownCode),
      asNumberIfDigits(l.insuranceCode),
      l.productName,
      qtyColumn === '원내' ? qty : 0,
      qtyColumn === '원외' ? qty : 0,
      l.unitPrice,
      l.rxType || '처방(EDI)',
      null,
      null,
    ])
  }
  const widths = [10, 10, 30, 14, 14, 16, 30, 12, 12, 10, 12, 14, 16]
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w))
  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

export function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
