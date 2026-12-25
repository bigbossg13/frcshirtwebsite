// Every FRC team's name and region, from The Blue Alliance (December 2026).
// It's a big file, so it only downloads when an add/edit form is opened.
let teamList;

export function loadTeamList() {
  teamList ??= fetch(new URL('./teams.json', import.meta.url))
    .then((res) => {
      if (!res.ok) throw new Error(`team list returned ${res.status}`);
      return res.json();
    })
    .catch((err) => {
      teamList = undefined; // so the next try downloads it again
      throw err;
    });
  return teamList;
}

// "1678x2910" is a collab: it has no single team name, but can have several regions.
export async function lookUpTeam(teamText) {
  const { regions, teams } = await loadTeamList();
  const numbers = teamText.match(/\d+/g) || [];
  const found = numbers.map((number) => teams[Number(number)]).filter(Boolean);
  const regionNames = found.filter((team) => team.length > 1).map((team) => regions[team[1]]);
  return {
    name: numbers.length === 1 && found.length ? found[0][0] : '',
    region: [...new Set(regionNames)].join(' / '),
  };
}
