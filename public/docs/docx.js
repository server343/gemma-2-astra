import { createZip } from './zip.js';
import { esc, header, relationships } from './xml.js';
import { plain, calloutColors } from './markdown.js';
import { chartImage, canvasPng, chartAsTable, canDrawCharts } from './chart.js';

const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w10="urn:schemas-microsoft-com:office:word"';
const runs = (items, bold = false) => items.map(run => {
  const props = (run.b || bold ? '<w:b/>' : '') + (run.i ? '<w:i/>' : '') + (run.c ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:shd w:val="clear" w:color="auto" w:fill="F0EEF8"/>' : '');
  return '<w:r>' + (props ? '<w:rPr>' + props + '</w:rPr>' : '') + '<w:t xml:space="preserve">' + esc(run.t) + '</w:t></w:r>';
}).join('');
const paragraph = (items, style, extra = '') => '<w:p><w:pPr>' + (style ? '<w:pStyle w:val="' + style + '"/>' : '') + extra + '</w:pPr>' + runs(items) + '</w:p>';
const mix = (hex, amount) => hex.match(/../g).map(part => Math.round(parseInt(part, 16) + (255 - parseInt(part, 16)) * amount).toString(16).padStart(2, '0')).join('').toUpperCase();
const jc = how => how === 'right' ? '<w:jc w:val="right"/>' : how === 'center' ? '<w:jc w:val="center"/>' : '';

const papers = {a4:[11906, 16838], letter:[12240, 15840]};
const marginTwips = {narrow:720, normal:1417, wide:1800};
const lineSpacing = {compact:252, normal:288, relaxed:360};
const fontFaces = {sans:'Calibri', serif:'Times New Roman', mono:'Consolas'};

export async function buildDocx(blocks, {title, meta = {}}) {
  const accent = meta.accent || '4B2BB5';
  if (!canDrawCharts()) blocks = blocks.map(block => block.type === 'chart' ? chartAsTable(block.spec) : block);
  const [paperW, paperH] = papers[meta.page] || papers.a4;
  const landscape = meta.orientation === 'landscape';
  const pageW = landscape ? paperH : paperW, pageH = landscape ? paperW : paperH;
  const margin = marginTwips[meta.margins] || 1417;
  const columns = meta.columns === 2 ? 2 : 1;
  const textWidth = pageW - margin * 2;
  const columnTwips = columns === 2 ? Math.floor((textWidth - 425) / 2) : textWidth;
  const font = fontFaces[meta.font] || 'Calibri';
  const bodySize = Math.round((meta.size || 11) * 2);
  const justify = meta.align === 'justify' ? '<w:jc w:val="both"/>' : '';
  let orderedLists = 0, bookmark = 0, chartCount = 0;
  const media = [];
  const body = [];
  const headings = [];
  let titled = false;
  const first = blocks.find(block => block.type === 'heading' && block.level === 1);
  const docTitle = meta.title || (first ? plain(first.runs) : title);

  const table = block => {
    const count = block.header.length;
    const width = Math.floor(textWidth / (columns === 2 ? 2 : 1) / count);
    const cell = (content, head, zebra, index) => '<w:tc><w:tcPr><w:tcW w:w="' + width + '" w:type="dxa"/>' + (head ? '<w:shd w:val="clear" w:color="auto" w:fill="' + mix(accent, .86) + '"/>' : zebra ? '<w:shd w:val="clear" w:color="auto" w:fill="F7F6FA"/>' : '') + '</w:tcPr>' +
      '<w:p><w:pPr><w:pStyle w:val="TableText"/>' + jc(block.align?.[index]) + '</w:pPr>' + runs(content, head) + '</w:p></w:tc>';
    return '<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="5000" w:type="pct"/><w:tblLayout w:type="autofit"/></w:tblPr><w:tblGrid>' +
      Array.from({length:count}, () => '<w:gridCol w:w="' + width + '"/>').join('') + '</w:tblGrid>' +
      '<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>' + block.header.map((content, index) => cell(content, true, false, index)).join('') + '</w:tr>' +
      block.rows.map((row, rowIndex) => '<w:tr><w:trPr><w:cantSplit/></w:trPr>' + row.map((content, index) => cell(content, false, rowIndex % 2 === 1, index)).join('') + '</w:tr>').join('') + '</w:tbl><w:p/>';
  };
  // Tarjetas de cifras: una tabla sin bordes con una celda por indicador.
  const kpiTable = items => {
    const perRow = Math.min(columns === 2 ? 2 : 4, items.length);
    const width = Math.floor(columnTwips / perRow);
    const rows = [];
    for (let start = 0; start < items.length; start += perRow) {
      const slice = items.slice(start, start + perRow);
      while (slice.length < perRow) slice.push(null);
      rows.push('<w:tr><w:trPr><w:cantSplit/></w:trPr>' + slice.map(item => '<w:tc><w:tcPr><w:tcW w:w="' + width + '" w:type="dxa"/>' + (item ? '<w:shd w:val="clear" w:color="auto" w:fill="' + mix(accent, .92) + '"/>' : '') + '<w:tcBorders><w:top w:val="single" w:sz="48" w:space="0" w:color="FFFFFF"/><w:left w:val="single" w:sz="' + (item ? 24 : 48) + '" w:space="0" w:color="' + (item ? accent : 'FFFFFF') + '"/><w:bottom w:val="single" w:sz="48" w:space="0" w:color="FFFFFF"/><w:right w:val="single" w:sz="48" w:space="0" w:color="FFFFFF"/></w:tcBorders></w:tcPr>' +
        (item ? '<w:p><w:pPr><w:spacing w:before="60" w:after="0"/></w:pPr><w:r><w:rPr><w:color w:val="6B7080"/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">' + esc(item.label) + '</w:t></w:r></w:p>' +
          '<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="' + accent + '"/><w:sz w:val="40"/></w:rPr><w:t xml:space="preserve">' + esc(item.value) + '</w:t></w:r></w:p>' +
          '<w:p><w:pPr><w:spacing w:before="0" w:after="60"/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="' + (/^[-−]/.test(item.note) ? 'B3261E' : /^\+/.test(item.note) ? '13795B' : '6B7080') + '"/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">' + esc(item.note || ' ') + '</w:t></w:r></w:p>' : '<w:p/>') + '</w:tc>').join('') + '</w:tr>');
    }
    return '<w:tbl><w:tblPr><w:tblW w:w="' + width * perRow + '" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>' + Array.from({length:perRow}, () => '<w:gridCol w:w="' + width + '"/>').join('') + '</w:tblGrid>' + rows.join('') + '</w:tbl><w:p/>';
  };
  const picture = (id, relId, widthEmu, heightEmu, name) => '<w:p><w:pPr><w:keepNext/><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + widthEmu + '" cy="' + heightEmu + '"/><wp:docPr id="' + id + '" name="' + esc(name) + '" descr="' + esc(name) + '"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="' + id + '" name="' + esc(name) + '"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="' + relId + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + widthEmu + '" cy="' + heightEmu + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';

  if (meta.cover) {
    body.push('<w:p><w:pPr><w:spacing w:before="3200" w:after="0"/></w:pPr></w:p>');
    body.push('<w:p><w:pPr><w:pStyle w:val="CoverTitle"/></w:pPr><w:r><w:t xml:space="preserve">' + esc(docTitle) + '</w:t></w:r></w:p>');
    if (meta.subtitle) body.push('<w:p><w:pPr><w:pStyle w:val="CoverSubtitle"/></w:pPr><w:r><w:t xml:space="preserve">' + esc(meta.subtitle) + '</w:t></w:r></w:p>');
    body.push('<w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="18" w:space="8" w:color="' + accent + '"/></w:pBdr><w:spacing w:before="480"/><w:ind w:right="6500"/></w:pPr></w:p>');
    for (const line of [meta.author, meta.date].filter(Boolean)) body.push('<w:p><w:pPr><w:pStyle w:val="CoverMeta"/></w:pPr><w:r><w:t xml:space="preserve">' + esc(line) + '</w:t></w:r></w:p>');
    body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    titled = true; // la portada ya usa el título
  }
  // Índice estático con enlaces internos (sin campos que obliguen a actualizar al abrir).
  let tocSlot = body.length;
  let skipFirst = meta.cover && first && plain(first.runs).trim().toLowerCase() === docTitle.trim().toLowerCase();
  for (const block of blocks) {
    if (block.type === 'heading') {
      if (skipFirst && block === first) { skipFirst = false; continue; }
      const isTitle = block.level === 1 && !titled;
      if (block.level === 1) titled = true;
      let mark = '';
      if (!isTitle && block.level <= 2) { const id = ++bookmark; headings.push({id, level:block.level, text:plain(block.runs)}); mark = id; }
      const style = isTitle ? 'Title' : 'Heading' + block.level;
      if (isTitle) tocSlot = body.length + 1;
      body.push(mark ? '<w:p><w:pPr><w:pStyle w:val="' + style + '"/></w:pPr><w:bookmarkStart w:id="' + mark + '" w:name="_Seccion' + mark + '"/>' + runs(block.runs) + '<w:bookmarkEnd w:id="' + mark + '"/></w:p>' : paragraph(block.runs, style));
    } else if (block.type === 'paragraph') body.push(paragraph(block.runs, '', justify));
    else if (block.type === 'list') {
      const id = block.ordered ? 2 + orderedLists++ : 1;
      for (const item of block.items) body.push(paragraph(item.runs, 'ListParagraph', '<w:numPr><w:ilvl w:val="' + item.level + '"/><w:numId w:val="' + id + '"/></w:numPr>' + justify));
    } else if (block.type === 'table') body.push(table(block));
    else if (block.type === 'kpi') body.push(kpiTable(block.items));
    else if (block.type === 'chart') {
      const image = chartImage(block.spec, 720, 400, accent, 2);
      if (!image) { body.push(table(chartAsTable(block.spec))); continue; }
      const index = ++chartCount;
      media.push({name:'word/media/chart' + index + '.png', data:await canvasPng(image.canvas)});
      const widthEmu = Math.round(columnTwips * 635 * 0.96);
      body.push(picture(100 + index, 'rIdImg' + index, widthEmu, Math.round(widthEmu * 400 / 720), 'Gráfico: ' + (block.spec.title || index)));
    }
    else if (block.type === 'callout') {
      const style = block.kind && calloutColors[block.kind] ? 'Callout' + block.kind[0].toUpperCase() + block.kind.slice(1) : 'Callout';
      block.paragraphs.forEach(runsList => body.push(paragraph(runsList, style)));
    }
    else if (block.type === 'code') for (const line of block.lines.length ? block.lines : ['']) body.push('<w:p><w:pPr><w:pStyle w:val="Code"/></w:pPr><w:r><w:t xml:space="preserve">' + esc(line) + '</w:t></w:r></w:p>');
    else if (block.type === 'rule') body.push('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="B9B2D6"/></w:pBdr></w:pPr></w:p>');
    else if (block.type === 'pagebreak') body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
  }
  let inserted = 0;
  if (meta.toc && headings.length) {
    const entries = ['<w:p><w:pPr><w:pStyle w:val="TocTitle"/></w:pPr><w:r><w:t>Índice</w:t></w:r></w:p>',
      ...headings.map(item => '<w:p><w:pPr><w:pStyle w:val="Toc' + item.level + '"/></w:pPr><w:hyperlink w:anchor="_Seccion' + item.id + '" w:history="1"><w:r><w:t xml:space="preserve">' + esc(item.text) + '</w:t></w:r></w:hyperlink></w:p>'),
      '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'];
    body.splice(tocSlot, 0, ...entries);
    inserted = entries.length;
  }
  if (!body.length) body.push('<w:p/>');
  const pageSetup = '<w:pgSz w:w="' + pageW + '" w:h="' + pageH + '"' + (landscape ? ' w:orient="landscape"' : '') + '/><w:pgMar w:top="' + margin + '" w:right="' + margin + '" w:bottom="' + margin + '" w:left="' + margin + '" w:header="708" w:footer="708" w:gutter="0"/>';
  const refs = '<w:headerReference w:type="default" r:id="rId3"/><w:footerReference w:type="default" r:id="rId4"/>';
  // Dos columnas: la portada, el título y el índice quedan en una sección de una columna y el texto, en otra de dos.
  if (columns === 2) {
    body.splice(tocSlot + inserted, 0, '<w:p><w:pPr><w:sectPr>' + refs + pageSetup + (meta.cover ? '<w:titlePg/>' : '') + '</w:sectPr></w:pPr></w:p>');
  }
  const finalSection = '<w:sectPr>' + (columns === 2 ? '<w:type w:val="continuous"/>' : refs) + pageSetup + (columns === 2 ? '<w:cols w:num="2" w:space="425"/>' : '') + (meta.cover && columns !== 2 ? '<w:titlePg/>' : '') + '</w:sectPr>';
  const footerText = meta.footer || docTitle;
  const document = header + '<w:document ' + ns + '><w:body>' + body.join('') + finalSection + '</w:body></w:document>';
  const heading = (id, name, size, before, color, extra = '') => '<w:style w:type="paragraph" w:styleId="' + id + '"><w:name w:val="' + name + '"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="' + before + '" w:after="120"/>' + (id.startsWith('Heading') ? '<w:outlineLvl w:val="' + (Number(id.slice(7)) - 1) + '"/>' : '') + extra + '</w:pPr><w:rPr><w:b/><w:color w:val="' + color + '"/><w:sz w:val="' + size + '"/></w:rPr></w:style>';
  const tocStyle = (level, indent) => '<w:style w:type="paragraph" w:styleId="Toc' + level + '"><w:name w:val="toc ' + level + '"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="80"/><w:ind w:left="' + indent + '"/></w:pPr><w:rPr>' + (level === 1 ? '<w:b/>' : '') + '<w:color w:val="' + (level === 1 ? '22252E' : '4A4F5C') + '"/></w:rPr></w:style>';
  const calloutStyle = (id, name, hex) => '<w:style w:type="paragraph" w:styleId="' + id + '"><w:name w:val="' + name + '"/><w:basedOn w:val="Normal"/><w:pPr><w:pBdr><w:left w:val="single" w:sz="24" w:space="10" w:color="' + hex + '"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="' + mix(hex, .92) + '"/><w:spacing w:before="80" w:after="160"/><w:ind w:left="240" w:right="120"/></w:pPr></w:style>';
  const scale = bodySize / 22;
  const styles = header + '<w:styles ' + ns + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="' + font + '" w:hAnsi="' + font + '" w:eastAsia="' + font + '" w:cs="' + font + '"/><w:sz w:val="' + bodySize + '"/><w:szCs w:val="' + bodySize + '"/><w:lang w:val="es-ES"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="' + (lineSpacing[meta.spacing] || 288) + '" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    heading('Title', 'Title', Math.round(52 * scale), 0, accent, '<w:pBdr><w:bottom w:val="single" w:sz="18" w:space="6" w:color="' + accent + '"/></w:pBdr>') + heading('Heading1', 'heading 1', Math.round(36 * scale), 360, accent) + heading('Heading2', 'heading 2', Math.round(30 * scale), 280, accent) + heading('Heading3', 'heading 3', Math.round(26 * scale), 200, '3F4655') +
    '<w:style w:type="paragraph" w:styleId="CoverTitle"><w:name w:val="Cover Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="200" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:b/><w:color w:val="' + accent + '"/><w:sz w:val="76"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="CoverSubtitle"><w:name w:val="Cover Subtitle"/><w:basedOn w:val="Normal"/><w:rPr><w:color w:val="4A4F5C"/><w:sz w:val="32"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="CoverMeta"><w:name w:val="Cover Meta"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="60"/></w:pPr><w:rPr><w:color w:val="4A4F5C"/><w:sz w:val="24"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="TocTitle"><w:name w:val="TOC Heading"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:color w:val="' + accent + '"/><w:sz w:val="36"/></w:rPr></w:style>' + tocStyle(1, 0) + tocStyle(2, 360) +
    calloutStyle('Callout', 'Callout', accent) + Object.entries(calloutColors).map(([kind, hex]) => calloutStyle('Callout' + kind[0].toUpperCase() + kind.slice(1), 'Callout ' + kind, hex)).join('') +
    '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:ind w:left="720"/></w:pPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="40" w:after="40" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="' + Math.round(bodySize * 0.9) + '"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Header"><w:name w:val="header"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0"/></w:pPr><w:rPr><w:color w:val="6B7080"/><w:sz w:val="18"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="footer"/><w:basedOn w:val="Normal"/><w:pPr><w:tabs><w:tab w:val="right" w:pos="' + textWidth + '"/></w:tabs><w:spacing w:after="0"/></w:pPr><w:rPr><w:color w:val="6B7080"/><w:sz w:val="18"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F0EEF8"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/></w:rPr></w:style>' +
    '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
    '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders>' +
    ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side => '<w:' + side + ' w:val="single" w:sz="4" w:space="0" w:color="C9C4DA"/>').join('') + '</w:tblBorders></w:tblPr></w:style></w:styles>';
  const level = (index, text, format) => '<w:lvl w:ilvl="' + index + '"><w:start w:val="1"/><w:numFmt w:val="' + format + '"/><w:lvlText w:val="' + text + '"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="' + (720 + index * 360) + '" w:hanging="360"/></w:pPr></w:lvl>';
  const numbering = header + '<w:numbering ' + ns + '>' +
    '<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>' + level(0, '•', 'bullet') + level(1, '–', 'bullet') + level(2, '▪', 'bullet') + '</w:abstractNum>' +
    '<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>' + level(0, '%1.', 'decimal') + level(1, '%2.', 'lowerLetter') + level(2, '%3.', 'lowerRoman') + '</w:abstractNum>' +
    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' +
    Array.from({length:orderedLists}, (_, index) => '<w:num w:numId="' + (2 + index) + '"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>').join('') + '</w:numbering>';
  // Marca de agua: texto girado detrás del contenido (forma de Word estándar) en la cabecera.
  const watermark = meta.watermark ? '<w:p><w:pPr><w:pStyle w:val="Header"/></w:pPr><w:r><w:pict><v:shapetype id="_x0000_t136" coordsize="21600,21600" o:spt="136" adj="10800" path="m@7,l@8,m@5,21600l@6,21600e"><v:formulas><v:f eqn="sum #0 0 10800"/><v:f eqn="prod #0 2 1"/><v:f eqn="sum 21600 0 @1"/><v:f eqn="sum 0 0 @2"/><v:f eqn="sum 21600 0 @3"/><v:f eqn="if @0 @3 0"/><v:f eqn="if @0 21600 @1"/><v:f eqn="if @0 0 @2"/><v:f eqn="if @0 @4 21600"/><v:f eqn="mid @5 @6"/><v:f eqn="mid @8 @5"/><v:f eqn="mid @7 @8"/><v:f eqn="mid @6 @7"/><v:f eqn="sum @6 0 @5"/></v:formulas><v:path textpathok="t" o:connecttype="custom" o:connectlocs="@9,0;@10,10800;@11,21600;@12,10800" o:connectangles="270,180,90,0"/><v:textpath on="t" fitshape="t"/><v:handles><v:h position="#0,bottomRight" xrange="6629,14971"/></v:handles><o:lock v:ext="edit" text="t" shapetype="t"/></v:shapetype><v:shape id="PowerPlusWaterMarkObject1" o:spid="_x0000_s2049" type="#_x0000_t136" style="position:absolute;margin-left:0;margin-top:0;width:' + Math.min(470, 40 + String(meta.watermark).length * 38) + 'pt;height:90pt;rotation:315;z-index:-251658752;mso-position-horizontal:center;mso-position-horizontal-relative:margin;mso-position-vertical:center;mso-position-vertical-relative:margin" o:allowincell="f" fillcolor="#e4e1ec" stroked="f"><v:fill opacity=".6"/><v:textpath style="font-family:&quot;Calibri&quot;;font-size:1pt" string="' + esc(String(meta.watermark).toUpperCase().slice(0, 24)) + '"/><w10:wrap anchorx="margin" anchory="margin"/></v:shape></w:pict></w:r></w:p>' : '';
  const headerPart = header + '<w:hdr ' + ns + '>' + watermark + '<w:p><w:pPr><w:pStyle w:val="Header"/><w:jc w:val="right"/></w:pPr><w:r><w:t xml:space="preserve">' + esc(meta.header || docTitle) + '</w:t></w:r></w:p></w:hdr>';
  const footerPart = header + '<w:ftr ' + ns + '><w:p><w:pPr><w:pStyle w:val="Footer"/></w:pPr><w:r><w:t xml:space="preserve">' + esc(footerText) + '</w:t></w:r>' +
    (meta.pagenumbers === false ? '' : '<w:r><w:tab/></w:r><w:r><w:t xml:space="preserve">Página </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>') + '</w:p></w:ftr>';
  const types = header + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' + (media.length ? '<Default Extension="png" ContentType="image/png"/>' : '') +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' +
    '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>';
  const core = header + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>' + esc(docTitle) + '</dc:title><dc:creator>' + esc(meta.author || 'Gemma 2.1 Astra') + '</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">' + new Date().toISOString().replace(/\.\d+Z$/, 'Z') + '</dcterms:created></cp:coreProperties>';
  const documentRels = [['rId1', 'officeDocument/2006/relationships/styles', 'styles.xml'], ['rId2', 'officeDocument/2006/relationships/numbering', 'numbering.xml'], ['rId3', 'officeDocument/2006/relationships/header', 'header1.xml'], ['rId4', 'officeDocument/2006/relationships/footer', 'footer1.xml'], ...media.map((item, index) => ['rIdImg' + (index + 1), 'officeDocument/2006/relationships/image', 'media/chart' + (index + 1) + '.png'])];
  return createZip([
    {name:'[Content_Types].xml', data:types},
    {name:'_rels/.rels', data:relationships([['rId1', 'officeDocument/2006/relationships/officeDocument', 'word/document.xml'], ['rId2', 'package/2006/relationships/metadata/core-properties', 'docProps/core.xml']])},
    {name:'word/document.xml', data:document},
    {name:'word/_rels/document.xml.rels', data:relationships(documentRels)},
    {name:'word/styles.xml', data:styles},
    {name:'word/numbering.xml', data:numbering},
    {name:'word/header1.xml', data:headerPart},
    {name:'word/footer1.xml', data:footerPart},
    {name:'docProps/core.xml', data:core},
    ...media
  ], 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
}
