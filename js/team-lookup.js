// Every team's name and region: FRC from The Blue Alliance, FTC from FTCScout (December 2026).
// They're big files, so each one only downloads when an add/edit form needs it.
const LIST_FILES = { FRC: './teams.json', FTC: './teams-ftc.json' };
const teamLists = {};

export function loadTeamList(program) {
  teamLists[program] ??= fetch(new URL(LIST_FILES[program], import.meta.url))
    .then((res) => {
      if (!res.ok) throw new Error(`team list returned ${res.status}`);
      return res.json();
    })
    .catch((err) => {
      delete teamLists[program]; // so the next try downloads it again
      throw err;
    });
  return teamLists[program];
}

// "1678x2910" is a collab: it has no single team name, but can have several regions.
export async function lookUpTeam(teamText, program) {
  const { regions, teams } = await loadTeamList(program);
  const numbers = teamText.match(/\d+/g) || [];
  const found = numbers.map((number) => teams[Number(number)]).filter(Boolean);
  const regionNames = found.filter((team) => team.length > 1).map((team) => regions[team[1]]);
  return {
    name: numbers.length === 1 && found.length ? found[0][0] : '',
    region: [...new Set(regionNames)].join(' / '),
  };
}
