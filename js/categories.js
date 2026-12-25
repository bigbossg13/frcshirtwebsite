// FRC teams by home region, looked up on The Blue Alliance in December 2026.
// FTC teams aren't listed there; the ones below come from the "PNW Shirts" sheet.
// For a team that isn't here, fill in Region on the shirt itself.
const REGION_TEAMS = {
  'Pacific Northwest': [
    360, 847, 955, 1778, 1899, 1983, 2046, 2147, 2374, 2412, 2733, 2910, 2928, 2976, 3636,
    4488, 4513, 4980, 5468, 5803, 6343, 7034, 7461, 9036, 9442, 9450,
    11970, 23383, 23511, // FTC
  ],
  California: [254, 330, 971, 973, 1323, 1678, 4144, 6665],
  Texas: [118, 148, 1477, 3005],
  Ontario: [1114, 2056],
  Israel: [1690, 5987, 6738],
  Michigan: [3357],
  'New York': [694],
  'North Carolina': [9496],
  Australia: [3132],
  Netherlands: [4481],
};

const TEAM_REGION = new Map(
  Object.entries(REGION_TEAMS).flatMap(([region, teams]) => teams.map((team) => [String(team), region])),
);

export const KNOWN_REGIONS = Object.keys(REGION_TEAMS);
const EVENTS = 'Events & Programs';
const COLLABS = 'Cross-Region Collabs';
const NOT_SET = 'Region Not Set';
const LAST_REGIONS = [COLLABS, EVENTS, NOT_SET];

// A collab such as "1678x2910" belongs to every region its teams are from.
export function regionsOf(item) {
  if (item.region) return [item.region];
  const teams = item.team.match(/\d+/g);
  if (!teams) return [EVENTS];
  const regions = [...new Set(teams.map((team) => TEAM_REGION.get(team)).filter(Boolean))];
  return regions.length ? regions : [NOT_SET];
}

// Each shirt appears under one heading, so cross-region collabs get their own.
export function regionHeading(item) {
  const regions = regionsOf(item);
  return regions.length > 1 ? COLLABS : regions[0];
}

// First match wins, so "Sweatshirt" and "Long Sleeve Shirt" are caught before "shirt".
const APPAREL = [
  ['Hats', /\bhat\b|snapback|beanie|\bcap\b/i],
  ['Jackets', /jacket|windbreaker|coat|vest/i],
  ['Hoodies & Sweatshirts', /hood|sweat|crewneck|zip/i],
  ['Long Sleeves', /long/i],
  ['Polos', /polo/i],
  ['T-Shirts', /shirt|\btee\b/i],
];
const APPAREL_ORDER = [
  'T-Shirts', 'Long Sleeves', 'Hoodies & Sweatshirts', 'Jackets', 'Polos', 'Hats', 'Other Apparel',
];

export function apparelOf(item) {
  return APPAREL.find(([, pattern]) => pattern.test(item.type || ''))?.[0] ?? 'Other Apparel';
}

// Both take a Map of name -> count and return the names in display order.
export function orderRegions(counts) {
  return [...counts.keys()].sort((a, b) => LAST_REGIONS.indexOf(a) - LAST_REGIONS.indexOf(b)
    || counts.get(b) - counts.get(a) || a.localeCompare(b));
}

export function orderApparel(counts) {
  return [...counts.keys()].sort((a, b) => APPAREL_ORDER.indexOf(a) - APPAREL_ORDER.indexOf(b));
}
