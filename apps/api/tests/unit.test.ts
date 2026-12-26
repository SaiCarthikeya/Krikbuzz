import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  calculatePredictionPoints,
  classifyRunBucket,
  isPredictionBucket,
} from '../src/engine/predictions.js';
import {
  answerFromSnapshotFallback,
  ASK_GREETING_REPLY,
  ASK_MIC_CHECK_REPLY,
  ASK_OUT_OF_SCOPE,
  ASK_REFUSAL,
  buildSnapshotFromRows,
  type MatchStatsSnapshot,
} from '../src/ai/ask.js';
import {
  generateAndPublishCommentary,
  isHighlightDelivery,
  resetCommentaryThrottle,
} from '../src/ai/commentary.js';
import { createAiProvider } from '../src/ai/provider.js';
import { InMemoryBus } from '../src/bus/inMemoryBus.js';
import type { DbPool } from '../src/db/pool.js';
import {
  buildDeterministicSummary,
  buildFocusedInningsPayload,
  isSummaryGrounded,
} from '../src/ai/summary.js';
import {
  applyDelivery,
  buildCommentaryTemplate,
  buildScorecard,
  calculateRunRate,
  formatOvers,
  isInningsComplete,
  isLegalDelivery,
  resolveExtraRuns,
} from '../src/engine/cricket.js';

describe('cricket engine', () => {
  describe('isLegalDelivery', () => {
    it('treats null, bye, and legbye as legal deliveries', () => {
      expect(isLegalDelivery(null)).toBe(true);
      expect(isLegalDelivery(undefined)).toBe(true);
      expect(isLegalDelivery('bye')).toBe(true);
      expect(isLegalDelivery('legbye')).toBe(true);
    });

    it('treats wide and noball as illegal deliveries', () => {
      expect(isLegalDelivery('wide')).toBe(false);
      expect(isLegalDelivery('noball')).toBe(false);
    });
  });

  describe('resolveExtraRuns', () => {
    it('enforces minimum 1 extra run for wide and noball', () => {
      expect(resolveExtraRuns('wide')).toBe(1);
      expect(resolveExtraRuns('wide', 0)).toBe(1);
      expect(resolveExtraRuns('noball', 0)).toBe(1);
      expect(resolveExtraRuns('wide', 2)).toBe(2);
    });

    it('preserves explicit extra runs for legal extras and normal balls', () => {
      expect(resolveExtraRuns(null)).toBe(0);
      expect(resolveExtraRuns('bye', 2)).toBe(2);
      expect(resolveExtraRuns('legbye', 1)).toBe(1);
    });
  });

  describe('formatOvers', () => {
    it('formats completed overs and remaining balls accurately', () => {
      expect(formatOvers(0)).toBe('0.0');
      expect(formatOvers(1)).toBe('0.1');
      expect(formatOvers(5)).toBe('0.5');
      expect(formatOvers(6)).toBe('1.0');
      expect(formatOvers(7)).toBe('1.1');
      expect(formatOvers(14)).toBe('2.2');
      expect(formatOvers(30)).toBe('5.0');
      expect(formatOvers(-3)).toBe('0.0');
    });
  });

  describe('calculateRunRate', () => {
    it('returns 0 when no legal balls have been bowled', () => {
      expect(calculateRunRate(0, 0)).toBe(0);
      expect(calculateRunRate(4, 0)).toBe(0);
    });

    it('calculates run rate rounded to 2 decimal places', () => {
      expect(calculateRunRate(12, 6)).toBe(12);
      expect(calculateRunRate(28, 14)).toBe(12);
      expect(calculateRunRate(10, 4)).toBe(15);
      expect(calculateRunRate(7, 9)).toBe(4.67);
    });
  });

  describe('isInningsComplete', () => {
    it('ends innings when all 10 wickets fall', () => {
      expect(isInningsComplete({ runs: 42, wickets: 10, legalBalls: 12 }, 5, 1, null)).toBe(true);
    });

    it('ends innings when allotted overs are completed', () => {
      expect(isInningsComplete({ runs: 50, wickets: 3, legalBalls: 30 }, 5, 1, null)).toBe(true);
      expect(isInningsComplete({ runs: 50, wickets: 3, legalBalls: 29 }, 5, 1, null)).toBe(false);
    });

    it('ends innings 2 when target is reached, ignoring target in innings 1', () => {
      expect(isInningsComplete({ runs: 51, wickets: 2, legalBalls: 20 }, 5, 2, 51)).toBe(true);
      expect(isInningsComplete({ runs: 50, wickets: 2, legalBalls: 20 }, 5, 2, 51)).toBe(false);
      expect(isInningsComplete({ runs: 80, wickets: 2, legalBalls: 20 }, 5, 1, 51)).toBe(false);
    });
  });

  describe('applyDelivery', () => {
    it('records a legal scoring shot and advances over position', () => {
      const result = applyDelivery(
        { runs: 28, wickets: 1, legalBalls: 14 },
        { runs: 4, extraType: null, isWicket: false },
        5,
        1,
        null,
      );

      expect(result.isLegal).toBe(true);
      expect(result.over).toBe(3);
      expect(result.ballInOver).toBe(3);
      expect(result.totalRunsAdded).toBe(4);
      expect(result.nextState).toEqual({ runs: 32, wickets: 1, legalBalls: 15 });
      expect(result.scoreAfter).toEqual({
        runs: 32,
        wickets: 1,
        overs: '2.3',
        runRate: 12.8,
      });
      expect(result.isOverComplete).toBe(false);
      expect(result.isInningsOver).toBe(false);
    });

    it('handles wide balls without advancing legalBalls or ballInOver', () => {
      const result = applyDelivery(
        { runs: 10, wickets: 0, legalBalls: 12 },
        { runs: 0, extraType: 'wide', isWicket: false },
        5,
        1,
        null,
      );

      expect(result.isLegal).toBe(false);
      expect(result.extraRuns).toBe(1);
      expect(result.totalRunsAdded).toBe(1);
      expect(result.over).toBe(3);
      expect(result.ballInOver).toBe(0);
      expect(result.nextState).toEqual({ runs: 11, wickets: 0, legalBalls: 12 });
      expect(result.scoreAfter.overs).toBe('2.0');
      expect(result.isOverComplete).toBe(false);
    });

    it('adds bat runs plus minimum 1 extra on a no-ball', () => {
      const result = applyDelivery(
        { runs: 12, wickets: 1, legalBalls: 6 },
        { runs: 4, extraType: 'noball', isWicket: false },
        5,
        1,
        null,
      );

      expect(result.isLegal).toBe(false);
      expect(result.extraRuns).toBe(1);
      expect(result.totalRunsAdded).toBe(5);
      expect(result.nextState).toEqual({ runs: 17, wickets: 1, legalBalls: 6 });
      expect(result.scoreAfter.overs).toBe('1.0');
    });

    it('counts bye and legbye as legal deliveries', () => {
      const bye = applyDelivery(
        { runs: 5, wickets: 0, legalBalls: 3 },
        { runs: 0, extraRuns: 2, extraType: 'bye' },
        5,
        1,
        null,
      );
      expect(bye.isLegal).toBe(true);
      expect(bye.nextState).toEqual({ runs: 7, wickets: 0, legalBalls: 4 });
      expect(bye.ballInOver).toBe(4);

      const legbye = applyDelivery(
        bye.nextState,
        { runs: 0, extraRuns: 1, extraType: 'legbye' },
        5,
        1,
        null,
      );
      expect(legbye.isLegal).toBe(true);
      expect(legbye.nextState).toEqual({ runs: 8, wickets: 0, legalBalls: 5 });
      expect(legbye.ballInOver).toBe(5);
    });

    it('marks the 6th legal ball as over complete', () => {
      const result = applyDelivery(
        { runs: 8, wickets: 0, legalBalls: 5 },
        { runs: 1 },
        5,
        1,
        null,
      );

      expect(result.over).toBe(1);
      expect(result.ballInOver).toBe(6);
      expect(result.scoreAfter.overs).toBe('1.0');
      expect(result.isOverComplete).toBe(true);
      expect(result.isInningsOver).toBe(false);
    });

    it('ends innings mid-over on the 10th wicket', () => {
      const result = applyDelivery(
        { runs: 33, wickets: 9, legalBalls: 14 },
        { runs: 0, isWicket: true, wicketType: 'bowled' },
        5,
        1,
        null,
      );

      expect(result.isWicket).toBe(true);
      expect(result.wicketType).toBe('bowled');
      expect(result.nextState.wickets).toBe(10);
      expect(result.isInningsOver).toBe(true);
      expect(result.isOverComplete).toBe(true);
    });

    it('ends innings 2 mid-over when target is chased down', () => {
      const result = applyDelivery(
        { runs: 48, wickets: 3, legalBalls: 21 },
        { runs: 4 },
        5,
        2,
        52,
      );

      expect(result.nextState.runs).toBe(52);
      expect(result.isInningsOver).toBe(true);
      expect(result.isOverComplete).toBe(true);
    });
  });

  describe('buildScorecard', () => {
    it('sets target to null in innings 1 and assigns teamA as batting team', () => {
      const scorecard = buildScorecard({
        teamA: 'IND',
        teamB: 'AUS',
        innings: 1,
        state: { runs: 28, wickets: 1, legalBalls: 14 },
        target: 99,
      });

      expect(scorecard).toEqual({
        battingTeam: 'IND',
        bowlingTeam: 'AUS',
        runs: 28,
        wickets: 1,
        legalBalls: 14,
        overs: '2.2',
        runRate: 12,
        target: null,
      });
    });

    it('includes target in innings 2 and swaps batting/bowling teams', () => {
      const scorecard = buildScorecard({
        teamA: 'IND',
        teamB: 'AUS',
        innings: 2,
        state: { runs: 18, wickets: 0, legalBalls: 6 },
        target: 55,
      });

      expect(scorecard.battingTeam).toBe('AUS');
      expect(scorecard.bowlingTeam).toBe('IND');
      expect(scorecard.target).toBe(55);
      expect(scorecard.overs).toBe('1.0');
      expect(scorecard.runRate).toBe(18);
    });
  });

  describe('buildCommentaryTemplate', () => {
    it('produces distinct deterministic descriptions for key outcomes', () => {
      const common = { batter: 'V. Kohli', bowler: 'M. Starc' };

      expect(
        buildCommentaryTemplate({ ...common, runs: 0, extraRuns: 0, extraType: null, isWicket: true, wicketType: 'bowled' }),
      ).toContain('WICKET');
      expect(
        buildCommentaryTemplate({ ...common, runs: 0, extraRuns: 1, extraType: 'wide', isWicket: false, wicketType: null }),
      ).toContain('Wide');
      expect(
        buildCommentaryTemplate({ ...common, runs: 4, extraRuns: 1, extraType: 'noball', isWicket: false, wicketType: null }),
      ).toContain('No ball');
      expect(
        buildCommentaryTemplate({ ...common, runs: 6, extraRuns: 0, extraType: null, isWicket: false, wicketType: null }),
      ).toContain('SIX');
      expect(
        buildCommentaryTemplate({ ...common, runs: 4, extraRuns: 0, extraType: null, isWicket: false, wicketType: null }),
      ).toContain('FOUR');
      expect(
        buildCommentaryTemplate({ ...common, runs: 0, extraRuns: 0, extraType: null, isWicket: false, wicketType: null }),
      ).toContain('Dot ball');
    });
  });
});

describe('predictions engine', () => {
  describe('isPredictionBucket', () => {
    it('accepts only valid bucket enum strings', () => {
      expect(isPredictionBucket('0-5')).toBe(true);
      expect(isPredictionBucket('6-10')).toBe(true);
      expect(isPredictionBucket('11+')).toBe(true);
      expect(isPredictionBucket('0-6')).toBe(false);
      expect(isPredictionBucket('12+')).toBe(false);
      expect(isPredictionBucket('')).toBe(false);
      expect(isPredictionBucket(5)).toBe(false);
    });
  });

  describe('classifyRunBucket', () => {
    it('classifies exact boundary run totals into the right bucket', () => {
      expect(classifyRunBucket(0)).toBe('0-5');
      expect(classifyRunBucket(5)).toBe('0-5');
      expect(classifyRunBucket(6)).toBe('6-10');
      expect(classifyRunBucket(10)).toBe('6-10');
      expect(classifyRunBucket(11)).toBe('11+');
      expect(classifyRunBucket(24)).toBe('11+');
    });
  });

  describe('calculatePredictionPoints', () => {
    it('awards 10 points for an exact match', () => {
      expect(calculatePredictionPoints('0-5', '0-5')).toBe(10);
      expect(calculatePredictionPoints('6-10', '6-10')).toBe(10);
      expect(calculatePredictionPoints('11+', '11+')).toBe(10);
    });

    it('awards 3 points for an adjacent bucket', () => {
      expect(calculatePredictionPoints('0-5', '6-10')).toBe(3);
      expect(calculatePredictionPoints('6-10', '0-5')).toBe(3);
      expect(calculatePredictionPoints('6-10', '11+')).toBe(3);
      expect(calculatePredictionPoints('11+', '6-10')).toBe(3);
    });

    it('awards 0 points for opposite buckets', () => {
      expect(calculatePredictionPoints('0-5', '11+')).toBe(0);
      expect(calculatePredictionPoints('11+', '0-5')).toBe(0);
    });
  });
});

describe('ask the match response scoping', () => {
  const sampleSnapshot: MatchStatsSnapshot = {
    match: {
      id: 'demo',
      title: 'India vs Australia (Live Demo)',
      teamA: 'IND',
      teamB: 'AUS',
      status: 'live',
      oversPerInnings: 5,
      cycleId: 1,
      currentInnings: 1,
      target: null,
    },
    innings: [
      {
        innings: 1,
        battingTeam: 'IND',
        bowlingTeam: 'AUS',
        runs: 10,
        wickets: 1,
        legalBalls: 3,
        overs: '0.3',
        runRate: 20,
        extras: { wide: 0, noball: 0, bye: 0, legbye: 0, total: 0 },
        overTotals: [{ over: 1, runs: 10 }],
      },
    ],
    batters: [
      {
        name: 'V. Kohli',
        innings: 1,
        runs: 10,
        ballsFaced: 2,
        fours: 1,
        sixes: 1,
        strikeRate: 500,
        isOut: false,
      },
    ],
    bowlers: [
      {
        name: 'M. Starc',
        innings: 1,
        legalBalls: 3,
        overs: '0.3',
        runsConceded: 10,
        wickets: 1,
        economy: 20,
      },
    ],
    leaders: {
      topScorer: {
        name: 'V. Kohli',
        innings: 1,
        runs: 10,
        ballsFaced: 2,
        fours: 1,
        sixes: 1,
        strikeRate: 500,
        isOut: false,
      },
      topWicketTaker: {
        name: 'M. Starc',
        innings: 1,
        legalBalls: 3,
        overs: '0.3',
        runsConceded: 10,
        wickets: 1,
        economy: 20,
      },
      mostSixes: null,
      bestEconomy: null,
    },
  };

  it('responds warmly to mic checks and greetings with match-question suggestions', () => {
    expect(answerFromSnapshotFallback(sampleSnapshot, 'mike testing')).toBe(ASK_MIC_CHECK_REPLY);
    expect(answerFromSnapshotFallback(sampleSnapshot, 'Mic check 1 2')).toBe(ASK_MIC_CHECK_REPLY);
    expect(answerFromSnapshotFallback(sampleSnapshot, 'Hello!')).toBe(ASK_GREETING_REPLY);
    expect(answerFromSnapshotFallback(sampleSnapshot, 'What can you do?')).toBe(ASK_GREETING_REPLY);
  });

  it('keeps match-data refusal for cricket/factual questions missing from data', () => {
    expect(answerFromSnapshotFallback(sampleSnapshot, 'Who is the umpire?')).toBe(ASK_REFUSAL);
    expect(
      answerFromSnapshotFallback(sampleSnapshot, 'What is the weather in Mumbai right now?'),
    ).toBe(ASK_REFUSAL);
  });

  it('guides users back to match topics for general unrelated questions', () => {
    expect(answerFromSnapshotFallback(sampleSnapshot, 'Tell me a joke')).toBe(ASK_OUT_OF_SCOPE);
    expect(answerFromSnapshotFallback(sampleSnapshot, 'What is the capital of France?')).toBe(
      ASK_OUT_OF_SCOPE,
    );
  });

  it('answers teams, squads, live state, dismissals, last ball, and unbatted squad lookups from built snapshot', () => {
    const built = buildSnapshotFromRows(
      {
        id: 'demo',
        title: 'India vs Australia (Live Demo)',
        team_a: 'IND',
        team_b: 'AUS',
        status: 'live',
        overs_per_innings: 5,
        cycle_id: 1,
        current_innings: 1,
        current_over: 1,
        last_seq: 3,
        target: null,
      },
      [
        {
          seq: 1,
          match_id: 'demo',
          cycle_id: 1,
          innings: 1,
          over_num: 1,
          ball_in_over: 1,
          is_legal: true,
          batter: 'R. Sharma',
          bowler: 'M. Starc',
          runs: 4,
          extra_runs: 0,
          extra_type: null,
          is_wicket: false,
          wicket_type: null,
          commentary: 'FOUR!',
          score_runs: 4,
          score_wickets: 0,
          score_overs: '0.1',
          score_run_rate: 24,
          created_at: new Date(),
        },
        {
          seq: 2,
          match_id: 'demo',
          cycle_id: 1,
          innings: 1,
          over_num: 1,
          ball_in_over: 2,
          is_legal: true,
          batter: 'R. Sharma',
          bowler: 'M. Starc',
          runs: 0,
          extra_runs: 0,
          extra_type: null,
          is_wicket: true,
          wicket_type: 'bowled',
          commentary: 'WICKET!',
          score_runs: 4,
          score_wickets: 1,
          score_overs: '0.2',
          score_run_rate: 12,
          created_at: new Date(),
        },
        {
          seq: 3,
          match_id: 'demo',
          cycle_id: 1,
          innings: 1,
          over_num: 1,
          ball_in_over: 3,
          is_legal: true,
          batter: 'V. Kohli',
          bowler: 'M. Starc',
          runs: 6,
          extra_runs: 0,
          extra_type: null,
          is_wicket: false,
          wicket_type: null,
          commentary: 'SIX!',
          score_runs: 10,
          score_wickets: 1,
          score_overs: '0.3',
          score_run_rate: 20,
          created_at: new Date(),
        },
      ],
    );

    const teamsAnswer = answerFromSnapshotFallback(built, 'Which teams are playing?');
    expect(teamsAnswer).toContain('India (IND)');
    expect(teamsAnswer).toContain('Australia (AUS)');
    expect(teamsAnswer).toContain('10/1');

    const whoArePlaying = answerFromSnapshotFallback(built, 'who are playing');
    expect(whoArePlaying).toContain('India (IND)');
    expect(whoArePlaying).toContain('Australia (AUS)');

    const teamMembers = answerFromSnapshotFallback(built, 'who are the team members');
    expect(teamMembers).toContain('V. Kohli');
    expect(teamMembers).toContain('M. Starc');

    const whoInTeam = answerFromSnapshotFallback(built, 'who is in india');
    expect(whoInTeam).toContain('India (IND) squad:');
    expect(whoInTeam).toContain('J. Bumrah');
    expect(whoInTeam).not.toContain('T. Head');

    const allPlayers = answerFromSnapshotFallback(built, 'Who are the players?');
    expect(allPlayers).toContain('V. Kohli');
    expect(allPlayers).toContain('M. Starc');
    expect(allPlayers).toContain('J. Bumrah');

    const ausPlayers = answerFromSnapshotFallback(built, 'Who is in the Australia squad?');
    expect(ausPlayers).toContain('Australia (AUS) squad:');
    expect(ausPlayers).toContain('T. Head');
    expect(ausPlayers).not.toContain('V. Kohli');

    const battingNow = answerFromSnapshotFallback(built, 'Who is batting right now?');
    expect(battingNow).toContain('India (IND)');
    expect(battingNow).toContain('V. Kohli');

    const gotOut = answerFromSnapshotFallback(built, 'Who got out?');
    expect(gotOut).toContain('R. Sharma');
    expect(gotOut).toContain('bowled');
    expect(gotOut).toContain('M. Starc');

    const lastBall = answerFromSnapshotFallback(built, 'What happened on the last ball?');
    expect(lastBall).toContain('V. Kohli');
    expect(lastBall).toContain('SIX');

    const oversLeft = answerFromSnapshotFallback(built, 'How many overs left?');
    expect(oversLeft).toContain('4.3 overs');
    expect(oversLeft).toContain('27 legal balls');

    const unbattedPlayer = answerFromSnapshotFallback(built, 'Is Bumrah playing?');
    expect(unbattedPlayer).toContain('J. Bumrah');
    expect(unbattedPlayer).toContain('has not batted or bowled yet');

    const battersList = answerFromSnapshotFallback(built, 'Who are the batters?');
    expect(battersList).toContain('R. Sharma');
    expect(battersList).toContain('V. Kohli');

    const unavailablePlayerAge = answerFromSnapshotFallback(built, "What is Kohli's age?");
    expect(unavailablePlayerAge).toBe(ASK_REFUSAL);

    const unavailableCaptain = answerFromSnapshotFallback(built, 'Who is the captain?');
    expect(unavailableCaptain).toBe(ASK_REFUSAL);

    const wordBoundary = answerFromSnapshotFallback(built, 'Move ahead quickly');
    expect(wordBoundary).toBe(ASK_OUT_OF_SCOPE);

    // Dynamic entity resolution: works on arbitrary teams/players with zero hardcoding
    const customMatch = buildSnapshotFromRows(
      {
        id: 'eng-nz',
        title: 'England vs New Zealand',
        team_a: 'ENG',
        team_b: 'NZ',
        status: 'live',
        overs_per_innings: 5,
        cycle_id: 1,
        current_innings: 1,
        current_over: 1,
        last_seq: 1,
        target: null,
      },
      [
        {
          seq: 1,
          match_id: 'eng-nz',
          cycle_id: 1,
          innings: 1,
          over_num: 1,
          ball_in_over: 1,
          is_legal: true,
          batter: 'J. Buttler',
          bowler: 'T. Boult',
          runs: 4,
          extra_runs: 0,
          extra_type: null,
          is_wicket: false,
          wicket_type: null,
          commentary: 'FOUR!',
          score_runs: 4,
          score_wickets: 0,
          score_overs: '0.1',
          score_run_rate: 24,
          created_at: new Date(),
        },
      ],
    );
    expect(answerFromSnapshotFallback(customMatch, 'sides playing?')).toContain('ENG vs NZ');
    expect(answerFromSnapshotFallback(customMatch, 'list ENG members')).toContain('J. Buttler');
    expect(answerFromSnapshotFallback(customMatch, 'tell me about Boult')).toContain('T. Boult (NZ)');
    expect(answerFromSnapshotFallback(customMatch, 'how is Buttler?')).toContain('4*');
  });
});

describe('G2 innings summary precision and grounding', () => {
  const baseInnings1: MatchStatsSnapshot = {
    match: {
      id: 'demo',
      title: 'India vs Australia (Live Demo)',
      teamA: 'IND',
      teamB: 'AUS',
      status: 'innings_break',
      oversPerInnings: 2,
      cycleId: 1,
      currentInnings: 1,
      target: null,
    },
    innings: [
      {
        innings: 1,
        battingTeam: 'IND',
        bowlingTeam: 'AUS',
        runs: 24,
        wickets: 0,
        legalBalls: 12,
        overs: '2.0',
        runRate: 12,
        extras: { wide: 1, noball: 0, bye: 0, legbye: 0, total: 1 },
        overTotals: [
          { over: 1, runs: 9 },
          { over: 2, runs: 15 },
        ],
      },
    ],
    batters: [
      {
        name: 'V. Kohli',
        innings: 1,
        runs: 18,
        ballsFaced: 8,
        fours: 2,
        sixes: 1,
        strikeRate: 225,
        isOut: false,
      },
    ],
    bowlers: [
      {
        name: 'M. Starc',
        innings: 1,
        legalBalls: 6,
        overs: '1.0',
        runsConceded: 9,
        wickets: 0,
        economy: 9,
      },
    ],
    leaders: {
      topScorer: {
        name: 'V. Kohli',
        innings: 1,
        runs: 18,
        ballsFaced: 8,
        fours: 2,
        sixes: 1,
        strikeRate: 225,
        isOut: false,
      },
      topWicketTaker: {
        name: 'M. Starc',
        innings: 1,
        legalBalls: 6,
        overs: '1.0',
        runsConceded: 9,
        wickets: 0,
        economy: 9,
      },
      mostSixes: null,
      bestEconomy: null,
    },
  };

  it('builds precise innings 1 summary with target, peak over, not-out marker, and 0-wicket economy wording', () => {
    const res = buildDeterministicSummary(baseInnings1, 1);
    expect(res.summary).toBe(
      'IND finished Innings 1 at 24/0 in 2.0 overs (RR 12.00). Target set for AUS: 25.',
    );
    expect(res.highlights[0]).toContain('peaking in Over 2 with 15 runs');
    expect(res.highlights[0]).toContain('1 extra');
    expect(res.highlights[1]).toContain('V. Kohli scored 18* off 8 balls');
    expect(res.highlights[1]).toContain('2 fours, 1 six, SR 225.00');
    expect(res.highlights[2]).toContain('Best economy: M. Starc conceded 9 runs in 1.0 over');
    expect(res.highlights[2]).toContain('with no wickets');
  });

  it('reports exact tie, chase win margin, and defend win margin in innings 2', () => {
    const makeInnings2 = (runs: number, wickets: number, legalBalls: number): MatchStatsSnapshot => ({
      ...baseInnings1,
      match: { ...baseInnings1.match, status: 'completed', currentInnings: 2, target: 25 },
      innings: [
        ...baseInnings1.innings,
        {
          innings: 2,
          battingTeam: 'AUS',
          bowlingTeam: 'IND',
          runs,
          wickets,
          legalBalls,
          overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
          runRate: Number(((runs / legalBalls) * 6).toFixed(2)),
          extras: { wide: 0, noball: 0, bye: 0, legbye: 0, total: 0 },
          overTotals: [{ over: 1, runs }],
        },
      ],
    });

    const tie = buildDeterministicSummary(makeInnings2(24, 3, 12), 2);
    expect(tie.summary).toContain('Match tied at 24 runs apiece!');

    const chase = buildDeterministicSummary(makeInnings2(26, 2, 10), 2);
    expect(chase.summary).toContain('AUS won by 8 wickets with 2 balls left, chasing 25.');

    const defend = buildDeterministicSummary(makeInnings2(20, 4, 12), 2);
    expect(defend.summary).toContain('IND won by 4 runs, defending 24.');
  });

  it('accepts grounded LLM summaries and rejects hallucinated numbers or missing score', () => {
    const payload = buildFocusedInningsPayload(baseInnings1, 1);

    const grounded = {
      summary: 'IND reached 24/0 in 2.0 overs (RR 12.00), setting AUS a target of 25.',
      highlights: [
        'IND scored 24/0 with 1 extra and 15 runs in Over 2.',
        'V. Kohli hit 18 off 8 balls with 2 fours and 1 six.',
        'M. Starc conceded 9 runs in 1.0 over (Econ 9.00).',
      ] as [string, string, string],
    };
    expect(isSummaryGrounded(grounded, payload)).toBe(true);

    const hallucinated = {
      ...grounded,
      highlights: [
        'IND smashed 42 runs in the powerplay.',
        grounded.highlights[1],
        grounded.highlights[2],
      ] as [string, string, string],
    };
    expect(isSummaryGrounded(hallucinated, payload)).toBe(false);

    const wrongScore = {
      ...grounded,
      summary: 'IND reached 28/1 in 2.0 overs.',
    };
    expect(isSummaryGrounded(wrongScore, payload)).toBe(false);
  });
});

describe('AI quota protection', () => {
  it('enters cooldown on HTTP 429 and skips duplicate requests until cooldown expires', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response('{"error":"quota exceeded"}', {
          status: 429,
          headers: { 'retry-after': '30' },
        }),
      );

    try {
      const provider = createAiProvider({
        aiPrimaryProvider: 'gemini',
        geminiApiKey: 'test-key',
        geminiModel: 'gemini-3.5-flash-lite',
        groqApiKey: '',
        groqModel: '',
      });

      expect(await provider.generate({ systemPrompt: 's', userPrompt: 'u1' })).toBeNull();
      expect(await provider.generate({ systemPrompt: 's', userPrompt: 'u2' })).toBeNull();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('throttles ball commentary to highlight deliveries and 15s cooldown unless forceLlm is set', async () => {
    resetCommentaryThrottle();
    expect(isHighlightDelivery({ runs: 0, isWicket: false })).toBe(false);
    expect(isHighlightDelivery({ runs: 1, isWicket: false })).toBe(false);
    expect(isHighlightDelivery({ runs: 4, isWicket: false })).toBe(true);
    expect(isHighlightDelivery({ runs: 6, isWicket: false })).toBe(true);
    expect(isHighlightDelivery({ runs: 0, isWicket: true })).toBe(true);

    let llmCalls = 0;
    const spyAi = {
      async generate() {
        llmCalls += 1;
        return 'Huge shot!';
      },
    };
    const fakePool = {
      query: async () => ({ rows: [], rowCount: 1 }),
    } as unknown as DbPool;
    const bus = new InMemoryBus();
    const baseBall = {
      seq: 1,
      matchId: 'throttle-test',
      cycleId: 1,
      innings: 1 as const,
      over: 1,
      ballInOver: 1,
      isLegal: true,
      batter: 'V. Kohli',
      bowler: 'M. Starc',
      runs: 0,
      extraRuns: 0,
      extraType: null,
      isWicket: false,
      wicketType: null,
      commentary: '',
      scoreAfter: { runs: 0, wickets: 0, overs: '0.1', runRate: 0 },
      createdAt: new Date().toISOString(),
    };

    // Routine dot ball with viewer -> 0 LLM calls
    await generateAndPublishCommentary({
      pool: fakePool,
      eventBus: bus,
      aiProvider: spyAi,
      getSubscriberCount: () => 2,
      ball: baseBall,
      forceLlm: false,
    });
    expect(llmCalls).toBe(0);

    // First highlight with viewer -> 1 LLM call
    await generateAndPublishCommentary({
      pool: fakePool,
      eventBus: bus,
      aiProvider: spyAi,
      getSubscriberCount: () => 2,
      ball: { ...baseBall, seq: 2, runs: 4 },
      forceLlm: false,
    });
    expect(llmCalls).toBe(1);

    // Immediate second highlight within 15s -> throttled (0 extra LLM calls)
    await generateAndPublishCommentary({
      pool: fakePool,
      eventBus: bus,
      aiProvider: spyAi,
      getSubscriberCount: () => 2,
      ball: { ...baseBall, seq: 3, runs: 6 },
      forceLlm: false,
    });
    expect(llmCalls).toBe(1);

    // Explicit admin simulate (forceLlm: true) bypasses highlight/throttle guard
    await generateAndPublishCommentary({
      pool: fakePool,
      eventBus: bus,
      aiProvider: spyAi,
      getSubscriberCount: () => 0,
      ball: { ...baseBall, seq: 4, runs: 1 },
      forceLlm: true,
    });
    expect(llmCalls).toBe(2);

    await bus.close();
  });
});
