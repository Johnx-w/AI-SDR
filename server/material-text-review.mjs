import { decodeMaterialText } from '../src/domain/material-upload.mjs';
import { hasModelHeader, tableParameters } from './model-parameters.mjs';

// Keep the source as text. Link destinations are metadata, never requested by the parser.
const links = /(!?)\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|([^\s)]+))(?:\s+["'][^)\n]*["'])?\s*\)/gu;
const referenceLinks = /(!?)\[([^\]\n]+)\]\[([^\]\n]*)\]/gu;
const definition = /^ {0,3}\[([^\]\n]+)\]:[ \t]*(?:<([^>\n]+)>|([^ \t]+))/u;
const referenceKey = (value) => value.trim().replace(/\s+/gu, ' ').toLowerCase();
const external = (path) => /^(?:[a-z][a-z0-9+.-]*:|[/\\])/iu.test(path);
const inline = /^data:image\/(?:png|jpeg|gif|webp);base64,([A-Za-z0-9+/=]+)$/iu;
const sourceText = (line) =>
  line.replace(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/giu, '内嵌图片');
function uploadedName(path) {
  if (external(path)) return '';
  try {
    const name = decodeURIComponent(path.replace(/^\.\//u, ''));
    return /^[^/\\?#\p{Cc}]+$/u.test(name) && name !== '..' && name !== '.' ? name : '';
  } catch {
    return '';
  }
}
const tableCells = (line) =>
  line
    .trim()
    .replace(/^\||\|$/gu, '')
    .split(/(?<!\\)\|/u)
    .map((cell) => cell.trim().replaceAll('\\|', '|'));
const delimiter = (line) =>
  line?.includes('|') && tableCells(line).every((value) => /^:?-{3,}:?$/u.test(value));
const heading = /^(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/u;
const fenceMark = /^ {0,3}(\x60{3,}|~{3,})/u;
const tooLarge = () =>
  Object.assign(new Error('原件已保留，正文超过可完整读取的容量，请分章上传后重新核对。'), {
    status: 422,
  });

export function textReview(bytes, markdown) {
  const text = decodeMaterialText(bytes);
  if (Buffer.byteLength(text) > 4 * 1024 * 1024) throw tooLarge();
  const lines = text.split(/\r\n?|\n/u, 100001);
  if (lines.length > 100000) throw tooLarge();
  const references = new Map();
  if (markdown) {
    let open = '';
    for (const line of lines) {
      const mark = fenceMark.exec(line)?.[1];
      if (mark && !open) open = mark;
      else if (open && mark?.startsWith(open) && line.trim() === mark) open = '';
      if (open || mark) continue;
      const found = definition.exec(line);
      if (found && !references.has(referenceKey(found[1])))
        references.set(referenceKey(found[1]), found[2] ?? found[3]);
    }
  }
  const blocks = [],
    recognition = [],
    parameters = [],
    pictures = [],
    headings = [];
  let fence = '',
    table;
  const refFor = (i) => [...headings.filter(Boolean), '第 ' + (i + 1) + ' 行'].join(' · ');
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) {
      table = undefined;
      continue;
    }
    if (blocks.length >= 10000 || pictures.length >= 1000) throw tooLarge();
    const marker = markdown && fenceMark.exec(line)?.[1];
    if (marker && !fence) fence = marker;
    else if (fence && marker?.startsWith(fence) && line.trim() === marker) fence = '';
    const syntax = markdown && !fence && !marker;
    const atx = syntax && heading.exec(line);
    const setext =
      syntax && line.trim() && !line.includes('|') && /^(?:=+|-+)\s*$/u.exec(lines[i + 1] || '');
    const level = atx ? atx[1].length : setext ? (setext[0][0] === '=' ? 1 : 2) : 0;
    if (level) {
      headings.length = level - 1;
      headings.push((atx?.[2] ?? line.trim()).slice(0, 160));
    }
    const ref = refFor(i);
    if (syntax && !table && line.includes('|') && delimiter(lines[i + 1])) {
      table = { first: i, ref, headers: tableCells(line) };
      continue;
    }
    if (table && i === table.first + 1) continue;
    if (table && syntax && line.trim() && line.includes('|')) {
      const row = tableCells(line);
      blocks.push({
        kind: 'row',
        ref,
        tableRef: table.ref,
        tableRow: i - table.first,
        headers: table.headers,
        row: row.map(sourceText),
        text: sourceText(line),
      });
      if (table.headers.some(hasModelHeader)) {
        const cells = row.flatMap((value, c) =>
          table.headers[c] && value
            ? [{ field: table.headers[c], value, ref: ref + ' · 第 ' + (c + 1) + ' 列' }]
            : [],
        );
        if (cells.find((cell) => hasModelHeader(cell.field)))
          for (const item of tableParameters(cells, { page: 1 }))
            parameters.push({ ...item, quote: line, evidence: [{ page: 1, ref: item.ref }] });
      } else recognition.push({ ref, page: 1, text: line });
    } else {
      table = undefined;
      blocks.push({
        kind: 'text',
        ref,
        text: syntax ? sourceText(line) : line,
        ...(level ? { heading: level } : {}),
      });
      if (line.trim() && !level && !fence && !marker && (!syntax || !links.test(line)))
        recognition.push({ ref, page: 1, text: line });
      links.lastIndex = 0;
    }
    if (!syntax) continue;
    const destinations = [
      ...[...line.matchAll(links)].map((match) => ({ match, path: match[3] ?? match[4] })),
      ...[...line.matchAll(referenceLinks)].map((match) => ({
        match,
        path: references.get(referenceKey(match[3] || match[2])),
      })),
    ].sort((a, b) => a.match.index - b.match.index);
    for (const [index, { match, path }] of destinations.entries()) {
      const image = !!match[1];
      if (!image && (!path || !external(path))) continue;
      const source = ref + (image ? ' · 图片 ' : ' · 外链 ') + (index + 1);
      const encoded = image && inline.exec(path)?.[1];
      const inlineBytes =
        encoded && encoded.length <= 1024 * 1024 ? Buffer.from(encoded, 'base64') : undefined;
      const entry = {
        ref: source,
        path: encoded ? '内嵌图片' : (path ?? '图片引用未定义'),
        name: uploadedName(path),
        caption: match[2],
        image,
        inlineBytes,
      };
      if (image && table) {
        entry.tableRef = table.ref;
        entry.tableRow = i - table.first;
        entry.tableColumn = Math.max(
          1,
          line.slice(0, match.index).split(/(?<!\\)\|/u).length -
            (line.trimStart().startsWith('|') ? 1 : 0),
        );
      }
      pictures.push(entry);
    }
  }
  if (!text.trim())
    throw Object.assign(new Error('正文没有可读文字，请检查原件。'), { status: 422 });
  return { blocks, recognition, parameters, pictures };
}
