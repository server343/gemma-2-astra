import { createZip } from './zip.js';
import { esc, header, relationships } from './xml.js';
import { plain } from './markdown.js';

const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const runs = (items, bold = false) => items.map(run => {
  const props = (run.b || bold ? '<w:b/>' : '') + (run.i ? '<w:i/>' : '') + (run.c ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:shd w:val="clear" w:color="auto" w:fill="F0EEF8"/>' : '');
  return '<w:r>' + (props ? '<w:rPr>' + props + '</w:rPr>' : '') + '<w:t xml:space="preserve">' + esc(run.t) + '</w:t></w:r>';
}).join('');
const paragraph = (items, style, extra = '') => '<w:p><w:pPr>' + (style ? '<w:pStyle w:val="' + style + '"/>' : '') + extra + '</w:pPr>' + runs(items) + '</w:p>';
const mix = (hex, amount) => hex.match(/../g).map(part => Math.round(parseInt(part, 16) + (255 - parseInt(part, 16)) * amount).toString(16).padStart(2, '0')).join('').toUpperCase();

function table(block, accent) {
  const columns = block.header.length;
  const width = Math.floor(9000 / columns);
  const cell = (content, head, zebra) => '<w:tc><w:tcPr><w:tcW w:w="' + width + '" w:type="dxa"/>' + (head ? '<w:shd w:val="clear" w:color="auto" w:fill="' + mix(accent, .86) + '"/>' : zebra ? '<w:shd w:val="clear" w:color="auto" w:fill="F7F6FA"/>' : '') + '</w:tcPr>' +
    '<w:p><w:pPr><w:pStyle w:val="TableText"/></w:pPr>' + runs(content, head) + '</w:p></w:tc>';
  return '<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="5000" w:type="pct"/><w:tblLayout w:type="autofit"/></w:tblPr><w:tblGrid>' +
    Array.from({length:columns}, () => '<w:gridCol w:w="' + width + '"/>').join('') + '</w:tblGrid>' +
    '<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>' + block.header.map(content => cell(content, true, false)).join('') + '</w:tr>' +
    block.rows.map((row, index) => '<w:tr><w:trPr><w:cantSplit/></w:trPr>' + row.map(content => cell(content, false, index % 2 === 1)).join('') + '</w:tr>').join('') + '</w:tbl><w:p/>';
}

export function buildDocx(blocks, {title, meta = {}}) {
  const accent = meta.accent || '4B2BB5';
  let orderedLists = 0, bookmark = 0;
  const body = [];
  const headings = [];
  let titled = false;
  const first = blocks.find(block => block.type === 'heading' && block.level === 1);
  const docTitle = meta.title || (first ? plain(first.runs) : title);
  if (meta.cover) {
    body.push('<w:p><w:pPr><w:spacing w:before="3200" w:after="0"/></w:pPr></w:p>');
    body.push('<w:p><w:pPr><w:pStyle w:val="CoverTitle"/></w:pPr><w:r><w:t xml:space="preserve">' + esc(docTitle) + '</w:t></w:r></w:p>');
    if (meta.subtitle) body.push('<w:p><w:pPr><w:pStyle w:val="CoverSubtitle"/></w:pPr><w:r><w:t xml:space="preserve">' + esc(meta.subtitle) + '</w:t></w:r></w:p>');
    body.push('<w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="18" w:space="8" w:color="' + accent + '"/></w:pBdr><w:spacing w:before="480"/><w:ind w:right="6500"/></w:pPr></w:p>');
    const lines = [meta.author, meta.date].filter(Boolean);
    for (const line of lines) body.push('<w:p><w:pPr><w:pStyle w:val="CoverMeta"/></w:pPr><w:r><w:t xml:space="preserve">' + esc(line) + '</w:t></w:r></w:p>');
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
    } else if (block.type === 'paragraph') body.push(paragraph(block.runs));
    else if (block.type === 'list') {
      const id = block.ordered ? 2 + orderedLists++ : 1;
      for (const item of block.items) body.push(paragraph(item.runs, 'ListParagraph', '<w:numPr><w:ilvl w:val="' + item.level + '"/><w:numId w:val="' + id + '"/></w:numPr>'));
    } else if (block.type === 'table') body.push(table(block, accent));
    else if (block.type === 'callout') block.paragraphs.forEach(runsList => body.push(paragraph(runsList, 'Callout')));
    else if (block.type === 'code') for (const line of block.lines.length ? block.lines : ['']) body.push('<w:p><w:pPr><w:pStyle w:val="Code"/></w:pPr><w:r><w:t xml:space="preserve">' + esc(line) + '</w:t></w:r></w:p>');
    else if (block.type === 'rule') body.push('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="B9B2D6"/></w:pBdr></w:pPr></w:p>');
    else if (block.type === 'pagebreak') body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
  }
  if (meta.toc && headings.length) {
    const entries = ['<w:p><w:pPr><w:pStyle w:val="TocTitle"/></w:pPr><w:r><w:t>Índice</w:t></w:r></w:p>',
      ...headings.map(item => '<w:p><w:pPr><w:pStyle w:val="Toc' + item.level + '"/></w:pPr><w:hyperlink w:anchor="_Seccion' + item.id + '" w:history="1"><w:r><w:t xml:space="preserve">' + esc(item.text) + '</w:t></w:r></w:hyperlink></w:p>'),
      '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'];
    body.splice(tocSlot, 0, ...entries);
  }
  if (!body.length) body.push('<w:p/>');
  const footerText = meta.footer || docTitle;
  const document = header + '<w:document ' + ns + '><w:body>' + body.join('') +
    '<w:sectPr><w:headerReference w:type="default" r:id="rId3"/><w:footerReference w:type="default" r:id="rId4"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/>' + (meta.cover ? '<w:titlePg/>' : '') + '</w:sectPr></w:body></w:document>';
  const heading = (id, name, size, before, color, extra = '') => '<w:style w:type="paragraph" w:styleId="' + id + '"><w:name w:val="' + name + '"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="' + before + '" w:after="120"/>' + (id.startsWith('Heading') ? '<w:outlineLvl w:val="' + (Number(id.slice(7)) - 1) + '"/>' : '') + extra + '</w:pPr><w:rPr><w:b/><w:color w:val="' + color + '"/><w:sz w:val="' + size + '"/></w:rPr></w:style>';
  const tocStyle = (level, indent) => '<w:style w:type="paragraph" w:styleId="Toc' + level + '"><w:name w:val="toc ' + level + '"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="80"/><w:ind w:left="' + indent + '"/></w:pPr><w:rPr>' + (level === 1 ? '<w:b/>' : '') + '<w:color w:val="' + (level === 1 ? '22252E' : '4A4F5C') + '"/></w:rPr></w:style>';
  const styles = header + '<w:styles ' + ns + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="es-ES"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="288" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    heading('Title', 'Title', 52, 0, accent, '<w:pBdr><w:bottom w:val="single" w:sz="18" w:space="6" w:color="' + accent + '"/></w:pBdr>') + heading('Heading1', 'heading 1', 36, 360, accent) + heading('Heading2', 'heading 2', 30, 280, accent) + heading('Heading3', 'heading 3', 26, 200, '3F4655') +
    '<w:style w:type="paragraph" w:styleId="CoverTitle"><w:name w:val="Cover Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="200" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:b/><w:color w:val="' + accent + '"/><w:sz w:val="76"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="CoverSubtitle"><w:name w:val="Cover Subtitle"/><w:basedOn w:val="Normal"/><w:rPr><w:color w:val="4A4F5C"/><w:sz w:val="32"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="CoverMeta"><w:name w:val="Cover Meta"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="60"/></w:pPr><w:rPr><w:color w:val="4A4F5C"/><w:sz w:val="24"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="TocTitle"><w:name w:val="TOC Heading"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:color w:val="' + accent + '"/><w:sz w:val="36"/></w:rPr></w:style>' + tocStyle(1, 0) + tocStyle(2, 360) +
    '<w:style w:type="paragraph" w:styleId="Callout"><w:name w:val="Callout"/><w:basedOn w:val="Normal"/><w:pPr><w:pBdr><w:left w:val="single" w:sz="24" w:space="10" w:color="' + accent + '"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="' + mix(accent, .92) + '"/><w:spacing w:before="80" w:after="160"/><w:ind w:left="240" w:right="120"/></w:pPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:ind w:left="720"/></w:pPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="40" w:after="40" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="20"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Header"><w:name w:val="header"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0"/></w:pPr><w:rPr><w:color w:val="6B7080"/><w:sz w:val="18"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="footer"/><w:basedOn w:val="Normal"/><w:pPr><w:tabs><w:tab w:val="right" w:pos="9070"/></w:tabs><w:spacing w:after="0"/></w:pPr><w:rPr><w:color w:val="6B7080"/><w:sz w:val="18"/></w:rPr></w:style>' +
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
  const headerPart = header + '<w:hdr ' + ns + '><w:p><w:pPr><w:pStyle w:val="Header"/><w:jc w:val="right"/></w:pPr><w:r><w:t xml:space="preserve">' + esc(docTitle) + '</w:t></w:r></w:p></w:hdr>';
  const footerPart = header + '<w:ftr ' + ns + '><w:p><w:pPr><w:pStyle w:val="Footer"/></w:pPr><w:r><w:t xml:space="preserve">' + esc(footerText) + '</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t xml:space="preserve">Página </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>';
  const types = header + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' +
    '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>';
  const core = header + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>' + esc(docTitle) + '</dc:title><dc:creator>' + esc(meta.author || 'Gemma 2.1 Astra') + '</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">' + new Date().toISOString().replace(/\.\d+Z$/, 'Z') + '</dcterms:created></cp:coreProperties>';
  return createZip([
    {name:'[Content_Types].xml', data:types},
    {name:'_rels/.rels', data:relationships([['rId1', 'officeDocument/2006/relationships/officeDocument', 'word/document.xml'], ['rId2', 'package/2006/relationships/metadata/core-properties', 'docProps/core.xml']])},
    {name:'word/document.xml', data:document},
    {name:'word/_rels/document.xml.rels', data:relationships([['rId1', 'officeDocument/2006/relationships/styles', 'styles.xml'], ['rId2', 'officeDocument/2006/relationships/numbering', 'numbering.xml'], ['rId3', 'officeDocument/2006/relationships/header', 'header1.xml'], ['rId4', 'officeDocument/2006/relationships/footer', 'footer1.xml']])},
    {name:'word/styles.xml', data:styles},
    {name:'word/numbering.xml', data:numbering},
    {name:'word/header1.xml', data:headerPart},
    {name:'word/footer1.xml', data:footerPart},
    {name:'docProps/core.xml', data:core}
  ], 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
}
