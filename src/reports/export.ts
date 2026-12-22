import type { Lang, Translate } from '../i18n'
import { formatDate } from '../domain/dates'
import { receiptText, type Cell, type Column, type ReceiptData, type Report } from './build'

export function show(value: Cell, type: Column['type'], lang: Lang): string {
  if (value === null || value === '') return ''
  // A total row can carry the word "Total" in a date column.
  if (type === 'date') return /^\d{4}-\d\d-\d\d$/.test(String(value)) ? formatDate(String(value), lang) : String(value)
  if (typeof value === 'number') return value.toLocaleString('en-US', { maximumFractionDigits: 2 })
  return value
}
// The built-in PDF fonts cover English and Kiswahili but not every symbol we use on screen.
const plain = (s: string) => s.replaceAll('÷', '/').replaceAll('−', '-').replaceAll('…', '...').replaceAll('“', '"').replaceAll('”', '"').replaceAll('’', "'")

export async function reportPdf(r: Report, t: Translate, lang: Lang, generatedAt: Date = new Date()): Promise<Blob> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const wide = r.sections.some((s) => s.columns.length > 6)
  const doc = new jsPDF({ orientation: wide ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' })
  const width = doc.internal.pageSize.getWidth(), height = doc.internal.pageSize.getHeight(), margin = 12
  doc.setFont('helvetica', 'bold').setFontSize(16).text(plain(r.title), margin, 16)
  doc.setFont('helvetica', 'normal').setFontSize(10)
  const place = [r.farm.name, r.farm.district, t(`island.${r.farm.island}`)].filter(Boolean).join(', ')
  doc.text(plain(place), margin, 22)
  if (r.from && r.to) doc.text(plain(`${t('rep.period')}: ${formatDate(r.from, lang)} - ${formatDate(r.to, lang)} · TZS`), margin, 27)
  let y = 32
  const paragraph = (text: string, size: number) => {
    doc.setFont('helvetica', 'normal').setFontSize(size)
    for (const line of doc.splitTextToSize(plain(text), width - margin * 2) as string[]) {
      if (y > height - 16) { doc.addPage(); y = 16 }
      doc.text(line, margin, y)
      y += size * 0.45
    }
    y += 1.5
  }
  // Budget caveats must be read before the figures.
  if (r.id === 'budget') r.notes.forEach((n) => paragraph(n, 9))
  for (const s of r.sections) {
    if (y > height - 40) { doc.addPage(); y = 16 }
    y += 4
    doc.setFont('helvetica', 'bold').setFontSize(11).text(plain(s.title), margin, y)
    const numeric = (c: Column) => c.type === 'int' || c.type === 'money' || c.type === 'qty'
    autoTable(doc, {
      startY: y + 2, margin: { left: margin, right: margin, bottom: 14 },
      head: [s.columns.map((c) => plain(c.title))],
      body: s.rows.length ? s.rows.map((row) => row.map((v, i) => plain(show(v, s.columns[i]!.type, lang)))) : [[{ content: plain(t('rep.empty')), colSpan: s.columns.length }]],
      foot: s.total && s.rows.length ? [s.total.map((v, i) => plain(show(v, s.columns[i]!.type, lang)))] : undefined, showFoot: 'lastPage',
      styles: { fontSize: 8, cellPadding: 1.5, overflow: 'linebreak' },
      headStyles: { fillColor: [11, 74, 92] }, footStyles: { fillColor: [230, 236, 236], textColor: 20 },
      columnStyles: Object.fromEntries(s.columns.map((c, i) => [i, { halign: numeric(c) ? 'right' as const : 'left' as const, cellWidth: c.title === t('rc.id') ? 24 : 'auto' as const }])),
      didParseCell: (h) => { if (h.section !== 'body' && s.columns[h.column.index] && numeric(s.columns[h.column.index]!)) h.cell.styles.halign = 'right' },
    })
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4
    s.notes?.forEach((n) => paragraph(n, 8))
  }
  if (r.id !== 'budget') { y += 2; r.notes.forEach((n) => paragraph(n, 8)) }
  const pages = doc.getNumberOfPages()
  const stamp = new Intl.DateTimeFormat(lang === 'sw' ? 'sw-TZ' : 'en-GB', { timeZone: r.farm.timezone, dateStyle: 'medium', timeStyle: 'short' }).format(generatedAt)
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p).setFont('helvetica', 'normal').setFontSize(8)
    doc.text(plain(t('rep.generated', { date: stamp })), margin, height - 7)
    doc.text(t('rep.page', { n: p, total: pages }), width - margin, height - 7, { align: 'right' })
  }
  return doc.output('blob')
}

export async function receiptPdf(r: ReceiptData, t: Translate, lang: Lang): Promise<Blob> {
  const { jsPDF } = await import('jspdf')
  const doc = new jsPDF({ unit: 'mm', format: 'a6' })
  doc.setFont('courier', 'normal').setFontSize(9)
  doc.text(doc.splitTextToSize(plain(receiptText(r, t, lang)), 89) as string[], 8, 12)
  return doc.output('blob')
}

/** One raw-data sheet per section (no merged cells, ISO dates) after an information sheet. */
export function workbookSheets(r: Report, t: Translate, generatedAt: Date = new Date()) {
  const used = new Set<string>()
  const sheetName = (title: string) => {
    const base = title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 28).trim()
    let name = base
    for (let n = 2; used.has(name); n++) name = `${base} ${n}`
    used.add(name)
    return name
  }
  type XlsxCell = { value: string | number; type: StringConstructor | NumberConstructor; format?: string; fontWeight?: 'bold'; wrap?: boolean } | null
  const cell = (v: Cell, type: Column['type'], bold = false): XlsxCell => {
    if (v === null || v === '') return null
    const weight = bold ? { fontWeight: 'bold' as const } : {}
    return typeof v === 'number' ? { value: v, type: Number, format: type === 'qty' ? '#,##0.###' : '#,##0', ...weight } : { value: v, type: String, ...weight }
  }
  const info: [string, string][] = [[r.title, ''], [t('farm.name'), r.farm.name], ['Currency', 'TZS'], ...(r.from && r.to ? [[t('f.from'), r.from], [t('f.to'), r.to]] as [string, string][] : []), [t('rep.generated', { date: '' }).trim(), generatedAt.toISOString()], ...r.notes.map((n): [string, string] => [t('f.notes'), n])]
  return [
    { sheet: sheetName('Info'), data: info.map(([a, b]) => [cell(a, 'text', true), b ? { value: b, type: String, wrap: true } : null]), columns: [{ width: 28 }, { width: 100 }] },
    ...r.sections.map((s) => ({
      sheet: sheetName(s.title), stickyRowsCount: 1,
      data: [s.columns.map((c) => cell(c.title, 'text', true)), ...s.rows.map((row) => row.map((v, i) => cell(v, s.columns[i]!.type))), ...(s.total && s.rows.length ? [s.total.map((v, i) => cell(v, s.columns[i]!.type, true))] : [])],
      columns: s.columns.map((c) => ({ width: c.type === 'text' ? 26 : 16 })),
    })),
  ]
}
export async function reportXlsx(r: Report, t: Translate): Promise<Blob> {
  const { default: writeExcelFile } = await import('write-excel-file/browser')
  return writeExcelFile(workbookSheets(r, t) as Parameters<typeof writeExcelFile>[0]).toBlob()
}

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
export const fileName = (r: Report, extension: string) => `kukupro-${r.id}${r.from ? `-${r.from}-${r.to}` : ''}.${extension}`
