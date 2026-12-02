// Lecture de fichiers CSV et Excel (.xlsx) entièrement dans le navigateur, sans dépendance.

export function parseDelimited(source) {
  const text = source.replace(/^﻿/, '');
  const first = text.slice(0, text.indexOf('\n') >>> 0);
  const sep = ['\t', ';', ','].map((s) => [s, first.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** Extrait les fichiers d'une archive zip (format des .xlsx). */
async function unzip(buffer) {
  const v = new DataView(buffer);
  let end = buffer.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Fichier Excel illisible (format .xlsx attendu).');
  const files = new Map();
  let p = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true), skip = v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buffer, p + 46, nameLen));
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    files.set(name, async () => {
      const data = new Blob([new Uint8Array(buffer, start, size)]);
      return method === 0 ? data.text()
        : new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    });
    p += 46 + nameLen + skip;
  }
  return files;
}

async function parseXlsx(buffer) {
  const files = await unzip(buffer);
  const xml = async (name) => files.has(name)
    ? new DOMParser().parseFromString(await files.get(name)(), 'application/xml') : null;
  const tags = (node, name) => [...node.getElementsByTagNameNS('*', name)];
  const strings = tags((await xml('xl/sharedStrings.xml')) || document.createElement('x'), 'si')
    .map((si) => tags(si, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join(''));
  const sheetName = [...files.keys()].filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))[0];
  if (!sheetName) throw new Error('Aucune feuille trouvée dans ce fichier.');
  return tags(await xml(sheetName), 'row').map((r) => {
    const row = [];
    tags(r, 'c').forEach((c, i) => {
      const letters = /^[A-Z]+/.exec(c.getAttribute('r') || '')?.[0];
      const col = letters ? [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : i;
      const type = c.getAttribute('t');
      const raw = tags(c, type === 'inlineStr' ? 't' : 'v').map((x) => x.textContent).join('');
      row[col] = type === 's' ? strings[Number(raw)] ?? '' : raw;
    });
    return Array.from(row, (x) => x ?? '');
  });
}

export async function readTable(file) {
  const buffer = await file.arrayBuffer();
  if (/\.xlsx$/i.test(file.name)) return parseXlsx(buffer);
  if (/\.xls$/i.test(file.name)) throw new Error('Ancien format .xls : enregistrez le fichier en .xlsx ou .csv.');
  try {
    return parseDelimited(new TextDecoder('utf-8', { fatal: true }).decode(buffer));
  } catch {
    // CSV produit par Excel sous Windows.
    return parseDelimited(new TextDecoder('windows-1252').decode(buffer));
  }
}

const HEADERS = {
  name: ['nom', 'name', 'asset', 'objet'],
  category: ['categorie', 'category'],
  description: ['description', 'notes', 'details'],
  priority: ['priorite', 'priority'],
  queryEn: ['recherche', 'anglais', 'query', 'recherche anglais', 'nom anglais', 'english'],
};
const norm = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

/** Transforme un tableau en lignes d'import. Sans ligne d'en-tête reconnue : colonne A = nom, B = catégorie. */
export function toAssets(table) {
  const rows = table.filter((r) => r.some((c) => String(c).trim()));
  if (!rows.length) return [];
  const head = rows[0].map(norm);
  const cols = Object.fromEntries(Object.entries(HEADERS).map(([k, names]) => [k, head.findIndex((h) => names.includes(h))]));
  const hasHeader = cols.name >= 0;
  if (!hasHeader) Object.assign(cols, { name: 0, category: 1, description: 2, priority: 3, queryEn: 4 });
  const PRIORITY = { must: 2, haute: 2, high: 2, urgent: 2, 2: 2, should: 1, moyenne: 1, medium: 1, importante: 1, 1: 1 };
  return rows.slice(hasHeader ? 1 : 0).map((r) => {
    const get = (k) => String(r[cols[k]] ?? '').trim();
    return { name: get('name'), category: get('category'), description: get('description'),
      queryEn: get('queryEn'), priority: PRIORITY[norm(get('priority'))] || 0 };
  }).filter((a) => a.name);
}
