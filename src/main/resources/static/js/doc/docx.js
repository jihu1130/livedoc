// 문서(Quill 내용) → Word(.docx) 파일
//
// docx 라이브러리는 내보낼 때만 불러온다.
// 지원: 글꼴·크기·굵게·기울임·밑줄·취소선·위/아래 첨자·글자색·배경색·링크,
//       제목(H1~H3), 번호/글머리 목록·체크리스트, 들여쓰기, 정렬, 인용, 코드, 이미지, 표, 쪽 나눔, 머리글·바닥글·쪽 번호

import { normalizeSetup, isEmptySetup } from './headers.js';

const DOCX_URL = 'https://esm.sh/docx@9.5.1';
const TWIP_PER_MM = 56.7;
const PAGE_CONTENT_WIDTH_PX = (210 - 50) * 96 / 25.4; // A4 폭에서 좌우 여백 25mm씩 뺀 폭

/** '#abc', '#aabbcc', 'rgb(1, 2, 3)' → 'AABBCC' (모르는 형식이면 undefined) */
const hexColor = (value) => {
  if (!value) return undefined;
  const v = String(value).trim();
  let m = v.match(/^#([0-9a-f]{3})$/i);
  if (m) return m[1].split('').map((ch) => ch + ch).join('').toUpperCase();
  m = v.match(/^#([0-9a-f]{6})$/i);
  if (m) return m[1].toUpperCase();
  m = v.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (m) return m.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, '0')).join('').toUpperCase();
  return undefined;
};

/** 이미지 주소 → PNG 바이트와 크기 (Word가 모르는 형식(webp 등)도 그림판(canvas)으로 다시 그려 PNG로) */
const loadImage = async (src) => {
  // 이 서버의 이미지만 (외부 주소로 요청을 보내지 않는다. data:는 문서에 남아 있던 옛 이미지)
  if (typeof src !== 'string' || !(/^\/api\/images\/[0-9a-f]{32}$/.test(src) || src.startsWith('data:image/'))) {
    throw new Error('not a document image');
  }
  const res = await fetch(src);
  if (!res.ok) throw new Error(`image ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob());
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const scale = Math.min(1, PAGE_CONTENT_WIDTH_PX / bitmap.width);
  return {
    data: await blob.arrayBuffer(),
    width: Math.round(bitmap.width * scale),
    height: Math.round(bitmap.height * scale),
  };
};

/**
 * Quill Delta → 줄 목록.
 * 줄: { type: 'line', items: [{ text } | { image }], attrs } 또는 { type: 'pagebreak' }
 * (Quill은 줄 서식을 줄 끝 '\n'에 붙인다)
 */
const toLines = (delta) => {
  const lines = [];
  let items = [];
  for (const op of delta.ops) {
    if (typeof op.insert === 'string') {
      const parts = op.insert.split('\n');
      parts.forEach((part, i) => {
        if (part) items.push({ text: part, attrs: op.attributes ?? {} });
        if (i < parts.length - 1) {
          lines.push({ type: 'line', items, attrs: op.attributes ?? {} });
          items = [];
        }
      });
    } else if (op.insert?.pagebreak) {
      if (items.length) lines.push({ type: 'line', items, attrs: {} });
      items = [];
      lines.push({ type: 'pagebreak' });
    } else if (op.insert?.image) {
      items.push({ image: op.insert.image, attrs: op.attributes ?? {} });
    }
  }
  if (items.length) lines.push({ type: 'line', items, attrs: {} });
  return lines;
};

/** 내보내기: Quill 내용과 제목으로 .docx Blob 만들기 */
export const buildDocx = async (delta, title, pageSetup = {}) => {
  const d = await import(DOCX_URL);
  const {
    Document, Packer, Paragraph, TextRun, ExternalHyperlink, ImageRun, PageBreak,
    Table, TableRow, TableCell, WidthType, HeadingLevel, AlignmentType, LevelFormat, BorderStyle, ShadingType,
    Header, Footer, PageNumber, TabStopType, Tab,
  } = d;

  const images = new Map();
  const imageOf = async (src) => {
    if (!images.has(src)) images.set(src, await loadImage(src).catch(() => null));
    return images.get(src);
  };

  const runsOf = async (items) => {
    const runs = [];
    for (const item of items) {
      const a = item.attrs;
      if (item.image) {
        const img = await imageOf(item.image);
        if (img) {
          // 문서에서 크기를 바꾼 사진은 그 너비로 (비율 유지, 쪽 너비 이하)
          const w = Math.min(Number(a.width) || img.width, PAGE_CONTENT_WIDTH_PX);
          const h = Math.round(img.height * (w / img.width));
          runs.push(new ImageRun({ type: 'png', data: img.data, transformation: { width: Math.round(w), height: h } }));
        } else {
          runs.push(new TextRun({ text: '[이미지]', color: '888888' }));
        }
        continue;
      }
      const run = {
        text: item.text,
        bold: a.bold || undefined,
        italics: a.italic || undefined,
        underline: a.underline || a.link ? {} : undefined,
        strike: a.strike || undefined,
        superScript: a.script === 'super' || undefined,
        subScript: a.script === 'sub' || undefined,
        color: hexColor(a.color) ?? (a.link ? '2563EB' : undefined),
        shading: hexColor(a.background) ? { type: ShadingType.CLEAR, fill: hexColor(a.background), color: 'auto' } : undefined,
        font: a.font || (a.code ? 'Consolas' : undefined),
        size: a.size ? Math.round(parseFloat(a.size) * 1.5) : undefined, // px → 반 포인트
      };
      runs.push(a.link && /^https?:\/\//i.test(a.link)
        ? new ExternalHyperlink({ link: a.link, children: [new TextRun(run)] })
        : new TextRun(run));
    }
    return runs;
  };

  // 번호 목록은 목록이 끊길 때마다 1부터 다시 (instance를 바꿔서)
  let listInstance = 0;
  let prevList = null;

  const paragraphOf = async (line) => {
    const a = line.attrs;
    const children = await runsOf(line.items);
    if (a.list === 'checked' || a.list === 'unchecked') {
      children.unshift(new TextRun({ text: a.list === 'checked' ? '☑ ' : '☐ ' }));
    }
    const indent = Number(a.indent) || 0;
    const options = {
      children,
      heading: { 1: HeadingLevel.HEADING_1, 2: HeadingLevel.HEADING_2, 3: HeadingLevel.HEADING_3 }[a.header],
      alignment: { center: AlignmentType.CENTER, right: AlignmentType.RIGHT, justify: AlignmentType.JUSTIFIED }[a.align],
      spacing: { after: 120 },
    };
    if (a.list === 'ordered' || a.list === 'bullet') {
      if (prevList !== a.list) listInstance++;
      options.numbering = { reference: a.list, level: Math.min(indent, 8), instance: listInstance };
    } else if (indent) {
      options.indent = { left: indent * 720 };
    }
    prevList = a.list === 'ordered' || a.list === 'bullet' ? a.list : null;
    if (a.blockquote) {
      options.border = { left: { style: BorderStyle.SINGLE, size: 18, color: 'CCCCCC', space: 10 } };
      options.indent = { left: 360 };
    }
    if (a['code-block']) {
      options.shading = { type: ShadingType.CLEAR, fill: 'F3F4F6', color: 'auto' };
      options.children = (await runsOf(line.items.map((it) => ({ ...it, attrs: { ...it.attrs, code: true } }))));
    }
    return new Paragraph(options);
  };

  const body = [];
  const lines = toLines(delta);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.type === 'pagebreak') {
      prevList = null;
      body.push(new Paragraph({ children: [new PageBreak()] }));
      continue;
    }
    if (line.attrs.table) {
      // 같은 표의 줄을 모아서 행(row id)별로 나눈다. 한 줄 = 한 칸
      const rows = [];
      while (i < lines.length && lines[i].type === 'line' && lines[i].attrs.table) {
        const rowId = lines[i].attrs.table;
        if (rows.at(-1)?.id !== rowId) rows.push({ id: rowId, cells: [] });
        rows.at(-1).cells.push(await paragraphOf({ ...lines[i], attrs: { ...lines[i].attrs, table: undefined } }));
        i++;
      }
      i--;
      const colCount = Math.max(...rows.map((r) => r.cells.length));
      body.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: rows.map((r) => new TableRow({
          children: Array.from({ length: colCount }, (_, c) => new TableCell({
            width: { size: Math.floor(100 / colCount), type: WidthType.PERCENTAGE },
            children: [r.cells[c] ?? new Paragraph('')],
          })),
        })),
      }));
      body.push(new Paragraph(''));
      prevList = null;
      continue;
    }
    body.push(await paragraphOf(line));
  }

  const listLevels = (format, text) => Array.from({ length: 9 }, (_, level) => ({
    level,
    format,
    text: text(level),
    alignment: AlignmentType.START,
    style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
  }));

  // 머리글·바닥글: 글은 왼쪽, 쪽 번호는 탭으로 가운데·오른쪽 (본문 폭 160mm)
  const hf = normalizeSetup(pageSetup);
  const headersOf = () => {
    if (isEmptySetup(hf)) return {};
    const small = { size: 18, color: '6B7280' }; // 9pt
    const width = Math.round(160 * TWIP_PER_MM);
    const header = new Header({ children: [new Paragraph({ children: [new TextRun({ text: hf.header, ...small })] })] });
    const footRuns = [new TextRun({ text: hf.footer, ...small })];
    if (hf.pageNumber !== 'none') {
      footRuns.push(new TextRun({ children: hf.pageNumber === 'center' ? [new Tab()] : [new Tab(), new Tab()], ...small }));
      footRuns.push(new TextRun({ children: [PageNumber.CURRENT], ...small }));
    }
    const footer = new Footer({
      children: [new Paragraph({
        tabStops: [{ type: TabStopType.CENTER, position: Math.round(width / 2) }, { type: TabStopType.RIGHT, position: width }],
        children: footRuns,
      })],
    });
    const empty = () => new Paragraph('');
    const out = { headers: { default: header }, footers: { default: footer } };
    if (hf.skipFirst) {
      out.headers.first = new Header({ children: [empty()] });
      out.footers.first = new Footer({ children: [empty()] });
    }
    return out;
  };

  const doc = new Document({
    title: title || '',
    creator: 'LiveDoc',
    styles: {
      default: { document: { run: { font: 'Malgun Gothic', size: 24 } } }, // 기본 16px = 12pt
    },
    numbering: {
      config: [
        { reference: 'ordered', levels: listLevels(LevelFormat.DECIMAL, (l) => `%${l + 1}.`) },
        { reference: 'bullet', levels: listLevels(LevelFormat.BULLET, (l) => ['•', '◦', '▪'][l % 3]) },
      ],
    },
    sections: [{
      ...headersOf(),
      properties: {
        titlePage: !!hf.skipFirst && !isEmptySetup(hf),
        page: {
          size: { width: Math.round(210 * TWIP_PER_MM), height: Math.round(297 * TWIP_PER_MM) },
          margin: { top: 1417, right: 1417, bottom: 1417, left: 1417 }, // 25mm
        },
      },
      children: body.length ? body : [new Paragraph('')],
    }],
  });
  return Packer.toBlob(doc);
};
