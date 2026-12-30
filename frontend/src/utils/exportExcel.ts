export interface SalesReportRow {
  period: string;
  period_label?: string;
  total_orders: number;
  total_sales: number;
  cash_sales: number;
  card_sales: number;
  transfer_sales: number;
  delivery_sales: number;
}

export interface SalesReportMetrics {
  total_sales: number;
  total_orders: number;
  cash_sales: number;
  card_sales: number;
  transfer_sales: number;
  delivery_sales: number;
}

export interface ExportSalesReportParams {
  period: string;
  periodLabel: string;
  periodColumnHeader: string;
  scopeTitle: string;
  viewAll: boolean;
  activeMetrics: SalesReportMetrics;
  rows: Array<{
    displayLabel: string;
    total_orders: number;
    cash_sales: number;
    card_sales: number;
    transfer_sales: number;
    delivery_sales: number;
    total_sales: number;
  }>;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function getDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

function createZipStore(entries: Array<{ name: string; content: string }>): Uint8Array {
  const encoder = new TextEncoder();
  const now = new Date();
  const { dosTime, dosDate } = getDosDateTime(now);

  const prepared = entries.map((entry) => {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = encoder.encode(entry.content);
    const crc = crc32(dataBytes);
    return { nameBytes, dataBytes, crc };
  });

  let localSize = 0;
  let centralSize = 0;
  for (const item of prepared) {
    localSize += 30 + item.nameBytes.length + item.dataBytes.length;
    centralSize += 46 + item.nameBytes.length;
  }

  const totalSize = localSize + centralSize + 22;
  const output = new Uint8Array(totalSize);
  const view = new DataView(output.buffer);

  const offsets: number[] = [];
  let offset = 0;

  // Local file headers + file data
  for (const item of prepared) {
    offsets.push(offset);
    view.setUint32(offset, 0x04034b50, true); // Local file header signature
    view.setUint16(offset + 4, 20, true); // Version needed to extract (2.0)
    view.setUint16(offset + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(offset + 8, 0, true); // Compression method: STORE
    view.setUint16(offset + 10, dosTime, true);
    view.setUint16(offset + 12, dosDate, true);
    view.setUint32(offset + 14, item.crc, true);
    view.setUint32(offset + 18, item.dataBytes.length, true);
    view.setUint32(offset + 22, item.dataBytes.length, true);
    view.setUint16(offset + 26, item.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true); // Extra field length
    offset += 30;

    output.set(item.nameBytes, offset);
    offset += item.nameBytes.length;

    output.set(item.dataBytes, offset);
    offset += item.dataBytes.length;
  }

  const centralStart = offset;

  // Central directory headers
  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i];
    view.setUint32(offset, 0x02014b50, true); // Central directory signature
    view.setUint16(offset + 4, 20, true); // Version made by
    view.setUint16(offset + 6, 20, true); // Version needed
    view.setUint16(offset + 8, 0x0800, true); // UTF-8 flag
    view.setUint16(offset + 10, 0, true); // Compression method: STORE
    view.setUint16(offset + 12, dosTime, true);
    view.setUint16(offset + 14, dosDate, true);
    view.setUint32(offset + 16, item.crc, true);
    view.setUint32(offset + 20, item.dataBytes.length, true);
    view.setUint32(offset + 24, item.dataBytes.length, true);
    view.setUint16(offset + 28, item.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true); // Extra field length
    view.setUint16(offset + 32, 0, true); // File comment length
    view.setUint16(offset + 34, 0, true); // Disk number start
    view.setUint16(offset + 36, 0, true); // Internal file attributes
    view.setUint32(offset + 38, 0, true); // External file attributes
    view.setUint32(offset + 42, offsets[i], true); // Relative offset of local header
    offset += 46;

    output.set(item.nameBytes, offset);
    offset += item.nameBytes.length;
  }

  // End of central directory record
  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 4, 0, true); // Number of this disk
  view.setUint16(offset + 6, 0, true); // Disk where central directory starts
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, centralSize, true);
  view.setUint32(offset + 16, centralStart, true);
  view.setUint16(offset + 20, 0, true); // Comment length

  return output;
}

function escapeXml(value: string): string {
  return value
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeSheetName(name: string): string {
  const cleaned = name.replace(/[\\/*?:\[\]]/g, '').trim();
  return (cleaned || 'Informe').slice(0, 31);
}

function sanitizeFileName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

function roundCurrency(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function colLetter(colIndex: number): string {
  let col = colIndex;
  let letter = '';
  while (col > 0) {
    const rem = (col - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    col = Math.floor((col - 1) / 26);
  }
  return letter;
}

interface CellSpec {
  col: number; // 1-based
  type: 's' | 'n';
  value: string | number;
  style: number;
  formula?: string;
}

interface RowSpec {
  rowNum: number;
  height?: number;
  cells: CellSpec[];
}

export function buildSalesReportXlsx(params: ExportSalesReportParams): Uint8Array {
  const sharedStrings: string[] = [];
  const stringMap = new Map<string, number>();

  const getStringIdx = (text: string): number => {
    const existing = stringMap.get(text);
    if (existing !== undefined) return existing;
    const idx = sharedStrings.length;
    sharedStrings.push(text);
    stringMap.set(text, idx);
    return idx;
  };

  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const generatedAt = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

  const sheetName = sanitizeSheetName(`Ventas ${params.periodLabel}`);
  const rowsXmlSpecs: RowSpec[] = [];

  // Row 1: Main Title (merged A1:G1)
  rowsXmlSpecs.push({
    rowNum: 1,
    height: 28,
    cells: [
      { col: 1, type: 's', value: `INFORME DE VENTAS - ${params.periodLabel.toUpperCase()}`, style: 1 },
      { col: 2, type: 's', value: '', style: 1 },
      { col: 3, type: 's', value: '', style: 1 },
      { col: 4, type: 's', value: '', style: 1 },
      { col: 5, type: 's', value: '', style: 1 },
      { col: 6, type: 's', value: '', style: 1 },
      { col: 7, type: 's', value: '', style: 1 }
    ]
  });

  // Row 2: Subtitle / Metadata (merged A2:G2)
  rowsXmlSpecs.push({
    rowNum: 2,
    height: 20,
    cells: [
      { col: 1, type: 's', value: `Resumen activo: ${params.scopeTitle}   |   Generado: ${generatedAt}`, style: 2 }
    ]
  });

  // Row 4: Summary Section Heading (merged A4:G4)
  rowsXmlSpecs.push({
    rowNum: 4,
    height: 22,
    cells: [
      {
        col: 1,
        type: 's',
        value: params.viewAll ? 'RESUMEN ACUMULADO TOTAL' : 'RESUMEN DEL PERÍODO SELECCIONADO',
        style: 3
      },
      { col: 2, type: 's', value: '', style: 3 },
      { col: 3, type: 's', value: '', style: 3 },
      { col: 4, type: 's', value: '', style: 3 },
      { col: 5, type: 's', value: '', style: 3 },
      { col: 6, type: 's', value: '', style: 3 },
      { col: 7, type: 's', value: '', style: 3 }
    ]
  });

  // Row 5: Summary Headers
  rowsXmlSpecs.push({
    rowNum: 5,
    height: 22,
    cells: [
      { col: 1, type: 's', value: 'Alcance', style: 4 },
      { col: 2, type: 's', value: 'Órdenes', style: 4 },
      { col: 3, type: 's', value: 'Efectivo', style: 5 },
      { col: 4, type: 's', value: 'Tarjeta', style: 5 },
      { col: 5, type: 's', value: 'Transferencia', style: 5 },
      { col: 6, type: 's', value: 'Aplicación', style: 5 },
      { col: 7, type: 's', value: 'Total Ventas', style: 5 }
    ]
  });

  // Row 6: Active Summary Values
  rowsXmlSpecs.push({
    rowNum: 6,
    height: 22,
    cells: [
      { col: 1, type: 's', value: params.scopeTitle, style: 9 },
      { col: 2, type: 'n', value: Math.round(params.activeMetrics.total_orders || 0), style: 10 },
      { col: 3, type: 'n', value: roundCurrency(params.activeMetrics.cash_sales), style: 11 },
      { col: 4, type: 'n', value: roundCurrency(params.activeMetrics.card_sales), style: 11 },
      { col: 5, type: 'n', value: roundCurrency(params.activeMetrics.transfer_sales), style: 11 },
      { col: 6, type: 'n', value: roundCurrency(params.activeMetrics.delivery_sales), style: 11 },
      { col: 7, type: 'n', value: roundCurrency(params.activeMetrics.total_sales), style: 11 }
    ]
  });

  // Row 8: Breakdown Section Heading (merged A8:G8)
  rowsXmlSpecs.push({
    rowNum: 8,
    height: 22,
    cells: [
      {
        col: 1,
        type: 's',
        value: `DESGLOSE POR PERÍODO (${params.periodLabel.toUpperCase()})`,
        style: 3
      },
      { col: 2, type: 's', value: '', style: 3 },
      { col: 3, type: 's', value: '', style: 3 },
      { col: 4, type: 's', value: '', style: 3 },
      { col: 5, type: 's', value: '', style: 3 },
      { col: 6, type: 's', value: '', style: 3 },
      { col: 7, type: 's', value: '', style: 3 }
    ]
  });

  // Row 9: Table Headers
  rowsXmlSpecs.push({
    rowNum: 9,
    height: 22,
    cells: [
      { col: 1, type: 's', value: params.periodColumnHeader, style: 4 },
      { col: 2, type: 's', value: 'Órdenes', style: 4 },
      { col: 3, type: 's', value: 'Efectivo', style: 5 },
      { col: 4, type: 's', value: 'Tarjeta', style: 5 },
      { col: 5, type: 's', value: 'Transferencia', style: 5 },
      { col: 6, type: 's', value: 'Aplicación', style: 5 },
      { col: 7, type: 's', value: 'Total Período', style: 5 }
    ]
  });

  // Rows 10+: Breakdown Data Rows
  const dataStartRow = 10;
  let sumOrders = 0;
  let sumCash = 0;
  let sumCard = 0;
  let sumTransfer = 0;
  let sumDelivery = 0;
  let sumTotal = 0;

  params.rows.forEach((row, index) => {
    const rNum = dataStartRow + index;
    const orders = Math.round(row.total_orders || 0);
    const cash = roundCurrency(row.cash_sales);
    const card = roundCurrency(row.card_sales);
    const transfer = roundCurrency(row.transfer_sales);
    const delivery = roundCurrency(row.delivery_sales);
    const total = roundCurrency(row.total_sales);

    sumOrders += orders;
    sumCash += cash;
    sumCard += card;
    sumTransfer += transfer;
    sumDelivery += delivery;
    sumTotal += total;

    rowsXmlSpecs.push({
      rowNum: rNum,
      height: 20,
      cells: [
        { col: 1, type: 's', value: row.displayLabel, style: 6 },
        { col: 2, type: 'n', value: orders, style: 7 },
        { col: 3, type: 'n', value: cash, style: 8 },
        { col: 4, type: 'n', value: card, style: 8 },
        { col: 5, type: 'n', value: transfer, style: 8 },
        { col: 6, type: 'n', value: delivery, style: 8 },
        { col: 7, type: 'n', value: total, style: 8 }
      ]
    });
  });

  const dataEndRow = dataStartRow + params.rows.length - 1;
  const totalRowNum = dataStartRow + params.rows.length;

  // Totals Row at bottom of breakdown table
  if (params.rows.length > 0) {
    rowsXmlSpecs.push({
      rowNum: totalRowNum,
      height: 23,
      cells: [
        { col: 1, type: 's', value: 'TOTAL ACUMULADO', style: 12 },
        { col: 2, type: 'n', value: sumOrders, style: 13, formula: `SUM(B${dataStartRow}:B${dataEndRow})` },
        { col: 3, type: 'n', value: roundCurrency(sumCash), style: 14, formula: `SUM(C${dataStartRow}:C${dataEndRow})` },
        { col: 4, type: 'n', value: roundCurrency(sumCard), style: 14, formula: `SUM(D${dataStartRow}:D${dataEndRow})` },
        { col: 5, type: 'n', value: roundCurrency(sumTransfer), style: 14, formula: `SUM(E${dataStartRow}:E${dataEndRow})` },
        { col: 6, type: 'n', value: roundCurrency(sumDelivery), style: 14, formula: `SUM(F${dataStartRow}:F${dataEndRow})` },
        { col: 7, type: 'n', value: roundCurrency(sumTotal), style: 14, formula: `SUM(G${dataStartRow}:G${dataEndRow})` }
      ]
    });
  }

  const lastRowNum = params.rows.length > 0 ? totalRowNum : 9;

  // Render rows XML
  const sheetDataXml = rowsXmlSpecs
    .map((row) => {
      const heightAttr = row.height ? ` ht="${row.height}" customHeight="1"` : '';
      const cellsXml = row.cells
        .map((cell) => {
          const ref = `${colLetter(cell.col)}${row.rowNum}`;
          if (cell.type === 's') {
            const sIdx = getStringIdx(String(cell.value));
            return `<c r="${ref}" t="s" s="${cell.style}"><v>${sIdx}</v></c>`;
          }
          const formulaTag = cell.formula ? `<f>${escapeXml(cell.formula)}</f>` : '';
          return `<c r="${ref}" s="${cell.style}">${formulaTag}<v>${cell.value}</v></c>`;
        })
        .join('');
      return `<row r="${row.rowNum}"${heightAttr}>${cellsXml}</row>`;
    })
    .join('');

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/>
    <numFmt numFmtId="165" formatCode="#,##0"/>
  </numFmts>
  <fonts count="6">
    <font><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF1E293B"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><i/><sz val="10"/><color rgb="FF475569"/><name val="Calibri"/></font>
  </fonts>
  <fills count="5">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E3A8A"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="3">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FF1E3A8A"/></top>
      <bottom style="double"><color rgb="FF1E3A8A"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="15">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="165" fontId="4" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="4" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="165" fontId="4" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="4" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;

  const sharedStringsItems = sharedStrings
    .map((text) => `<si><t xml:space="preserve">${escapeXml(text)}</t></si>`)
    .join('');

  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">${sharedStringsItems}</sst>`;

  const worksheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="A1:G${lastRowNum}"/>
  <sheetViews>
    <sheetView tabSelected="1" workbookViewId="0"/>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  <cols>
    <col min="1" max="1" width="32" customWidth="1"/>
    <col min="2" max="2" width="13" customWidth="1"/>
    <col min="3" max="3" width="16" customWidth="1"/>
    <col min="4" max="4" width="16" customWidth="1"/>
    <col min="5" max="5" width="18" customWidth="1"/>
    <col min="6" max="6" width="16" customWidth="1"/>
    <col min="7" max="7" width="18" customWidth="1"/>
  </cols>
  <sheetData>${sheetDataXml}</sheetData>
  <mergeCells count="4">
    <mergeCell ref="A1:G1"/>
    <mergeCell ref="A2:G2"/>
    <mergeCell ref="A4:G4"/>
    <mergeCell ref="A8:G8"/>
  </mergeCells>
</worksheet>`;

  return createZipStore([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: rootRelsXml },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
    { name: 'xl/styles.xml', content: stylesXml },
    { name: 'xl/sharedStrings.xml', content: sharedStringsXml },
    { name: 'xl/worksheets/sheet1.xml', content: worksheetXml }
  ]);
}

export function exportSalesReportToExcel(params: ExportSalesReportParams): void {
  const xlsxBytes = buildSalesReportXlsx(params);
  const blob = new Blob([xlsxBytes.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });

  const now = new Date();
  const dateStamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const scopeSlug = params.viewAll ? 'Acumulado_Total' : sanitizeFileName(params.scopeTitle);
  const periodSlug = sanitizeFileName(params.periodLabel);
  const fileName = `Informe_Ventas_${periodSlug}_${scopeSlug || dateStamp}.xlsx`;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
