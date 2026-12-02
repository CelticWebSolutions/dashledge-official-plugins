// Pitchside's words. Every sport word the view shows comes from here, so a placement's
// Wording setting (football, the default, or soccer) changes all of them together.
// ESPN's own status codes (FT, HT, AET, FT-Pens, 63') pass through unchanged in both.
(function (root) {
  const WORDS = {
    football: {
      sport: 'Football', match: 'Match', matches: 'Matches', club: 'Club', clubs: 'Clubs',
      fixtures: 'Fixtures', results: 'Results', table: 'Table', pitch: 'Pitch',
      kickoff: 'Kick-off', fullTime: 'Full time', halfTime: 'Half time', extraTime: 'Extra time', penalties: 'Penalties',
      lineups: 'Line-ups', bench: 'Substitutes', onTarget: 'Shots on target', corners: 'Corners', fouls: 'Fouls',
      possession: 'Possession', shots: 'Shots', offsides: 'Offsides', saves: 'Saves', passing: 'Pass accuracy',
      yellow: 'Yellow cards', red: 'Red cards', postponed: 'Postponed', live: 'Live', follow: 'Clubs you follow',
      noMatches: 'No matches today', back: 'Back', venue: 'Ground', attendance: 'Attendance', commentary: 'Commentary', highlights: 'Highlights',
      // Table columns: played, won, drawn, lost, goal difference, points.
      cols: {played: 'P', won: 'W', drawn: 'D', lost: 'L', gd: 'GD', points: 'Pts'},
    },
    soccer: {
      sport: 'Soccer', match: 'Game', matches: 'Games', club: 'Team', clubs: 'Teams',
      fixtures: 'Schedule', results: 'Final scores', table: 'Standings', pitch: 'Field',
      kickoff: 'Start time', fullTime: 'Final', halfTime: 'Halftime', extraTime: 'Overtime', penalties: 'Shootout',
      lineups: 'Lineups', bench: 'Bench', onTarget: 'Shots on goal', corners: 'Corner kicks', fouls: 'Fouls',
      possession: 'Possession', shots: 'Shots', offsides: 'Offsides', saves: 'Saves', passing: 'Pass completion',
      yellow: 'Yellow cards', red: 'Red cards', postponed: 'Postponed', live: 'Live', follow: 'Teams you follow',
      noMatches: 'No games today', back: 'Returns', venue: 'Stadium', attendance: 'Attendance', commentary: 'Play-by-play', highlights: 'Highlights',
      cols: {played: 'GP', won: 'W', drawn: 'T', lost: 'L', gd: 'GD', points: 'PTS'},
    },
  };
  const MODES = Object.keys(WORDS);

  // The words for a placement's Wording setting; anything unknown reads as football.
  function terms(mode) {
    return WORDS[MODES.includes(mode) ? mode : 'football'];
  }

  // A match's status in a few characters, for the ticker. ESPN's codes stay as ESPN writes
  // them; only the long forms below follow the wording.
  function status(match, words) {
    const w = words || terms();
    if (!match) return '';
    if (match.phase === 'off') return match.detail || w.postponed;
    if (match.phase === 'half') return 'HT';
    if (match.phase === 'live' || match.phase === 'extra') return match.clock || match.detail;
    if (match.phase === 'pens') return 'PENS';
    if (match.phase === 'final') return match.detail || 'FT';
    return '';
  }

  // The long form, for the spotlight and the detail: "Half time" or "Halftime".
  function statusLong(match, words) {
    const w = words || terms();
    if (!match) return '';
    if (match.phase === 'half') return w.halfTime;
    if (match.phase === 'extra') return w.extraTime;
    if (match.phase === 'pens') return w.penalties;
    if (match.phase === 'off') return match.detail || w.postponed;
    if (match.phase === 'final') return /AET/i.test(match.detail) ? `${w.fullTime} (a.e.t.)` : /PEN/i.test(match.detail) ? `${w.fullTime} (${w.penalties.toLowerCase()})` : w.fullTime;
    return '';
  }

  root.PitchsideTerms = {terms, status, statusLong, MODES};
})(typeof window !== 'undefined' ? window : globalThis);
