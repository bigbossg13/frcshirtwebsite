const NEW_BADGE_DAYS = 14;

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

const addedAt = (item) => item.createdAt?.toMillis() ?? 0;

export function isNew(item, now = Date.now()) {
  return now - addedAt(item) < NEW_BADGE_DAYS * 24 * 60 * 60 * 1000;
}

// "1678x2910" sorts under 1678; events such as "FRC" have no number and go last.
function teamNumber(item) {
  const number = parseInt(item.team, 10);
  return Number.isNaN(number) ? Infinity : number;
}

function byTeam(a, b) {
  const [x, y] = [teamNumber(a), teamNumber(b)];
  if (x !== y) return x - y;
  return a.team.localeCompare(b.team) || a.name.localeCompare(b.name)
    || (a.year || '').localeCompare(b.year || '');
}

// Blank or non-numeric scores go last.
const wantScore = (item) => (Number.isNaN(parseFloat(item.trade)) ? -1 : parseFloat(item.trade));

const SORTS = {
  team: byTeam,
  name: (a, b) => a.name.localeCompare(b.name) || byTeam(a, b),
  want: (a, b) => wantScore(b) - wantScore(a) || byTeam(a, b),
  newest: (a, b) => addedAt(b) - addedAt(a) || byTeam(a, b),
};

export function sortItems(items, sortKey) {
  return [...items].sort(SORTS[sortKey]);
}

const CSV_COLUMNS = [
  ['Sheet', 'group'], ['Region', 'region'], ['Program', 'program'], ['Team', 'team'], ['Name', 'name'], ['Year', 'year'],
  ['Size', 'size'], ['Type', 'type'], ['Color', 'color'], ['Status', 'status'],
  ['NAM', 'nam'], ['Notes', 'notes'],
];

export function toCsv(items) {
  const cell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const rows = [
    CSV_COLUMNS.map(([heading]) => heading),
    ...items.map((item) => CSV_COLUMNS.map(([, key]) => item[key])),
  ];
  return rows.map((row) => row.map(cell).join(',')).join('\r\n');
}

export function offerText(item, siteUrl) {
  const anyYear = /^(any|all)$/i.test(item.year || '');
  const details = [
    anyYear ? 'any year' : item.year,
    item.size && item.size !== 'N/A' ? `size ${item.size}` : '',
    item.color,
    item.notes,
  ].filter((part) => part && part !== 'N/A');
  const program = item.program === 'FTC' && /\d/.test(item.team) ? 'FTC' : '';
  const title = ['Looking for:', program, item.team, item.name, item.type].filter(Boolean).join(' ');
  return `${title}${details.length ? ` (${details.join(', ')})` : ''}\nMy trade list: ${siteUrl}`;
}
