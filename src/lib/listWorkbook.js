import XLSXStyle from 'xlsx-js-style'

// Base das planilhas "Baixar lista em Excel": uma aba por lista, cabeçalho em português, datas e valores como
// data e número de verdade (ordenam, filtram e somam). Cada lista só declara as próprias colunas.

const FORMATS = { date:'dd/mm/yyyy', money:'"R$" #,##0.00', number:'#,##0.##' }

// Número de série do Excel, sem deslocar o dia pelo fuso.
function dateSerial(value) {
  const [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '') || []
  return year ? Date.UTC(Number(year), Number(month) - 1, Number(day)) / 86400000 + 25569 : ''
}

export const textColumn = (label, width, get) => ({ label, width, get:item => String(get(item) ?? '') })
export const dateColumn = (label, get) => ({ label, width:13, format:FORMATS.date, get:item => dateSerial(get(item)) })
export const moneyColumn = (label, get) => ({ label, width:16, format:FORMATS.money, get:item => Math.round((Number(get(item)) || 0) * 100) / 100 })
export const numberColumn = (label, width, get) => ({ label, width, format:FORMATS.number, get:item => Number(get(item)) || 0 })

export const optionLabel = (options, value) => (value ? options.find(option => option.v === value)?.l || value : '')

export function createListWorkbook(title, columns, items) {
  return appendListSheet(XLSXStyle.utils.book_new(), title, columns, items)
}

export function appendListSheet(workbook, title, columns, items) {
  const sheet = XLSXStyle.utils.aoa_to_sheet([
    columns.map(column => column.label),
    ...items.map(item => columns.map(column => column.get(item))),
  ])
  columns.forEach((column, index) => {
    const letter = XLSXStyle.utils.encode_col(index)
    sheet[`${letter}1`].s = { font:{ bold:true, color:{ rgb:'FFFFFF' } }, fill:{ fgColor:{ rgb:'1F4D3D' } }, alignment:{ vertical:'center' } }
    if (!column.format) return
    items.forEach((_, row) => {
      const cell = sheet[`${letter}${row + 2}`]
      if (cell?.t !== 'n') return
      cell.z = column.format
      cell.s = { numFmt:column.format, alignment:{ horizontal:column.format === FORMATS.date ? 'left' : 'right' } }
    })
  })
  sheet['!cols'] = columns.map(column => ({ wch:column.width }))
  sheet['!autofilter'] = { ref:`A1:${XLSXStyle.utils.encode_col(columns.length - 1)}${items.length + 1}` }
  XLSXStyle.utils.book_append_sheet(workbook, sheet, title)
  return workbook
}

export function downloadListWorkbook(workbook, name, date) {
  XLSXStyle.writeFile(workbook, `${name}_${date}.xlsx`)
}
