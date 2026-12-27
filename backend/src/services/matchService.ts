import type pg from 'pg';
import { pool, withTransaction } from '../db/pool.js';
import {
  calculateRunRate,
  formatOvers,
  isValidBucket,
  scorePrediction,
  type BallRecord,
  type ExtraType,
} from '../domain/cricket.js';

export interface MatchSummary {
  id: string;
  title: string;
  format: string;
  teamA: string;
  teamB: string;
  status: 'upcoming' | 'live' | 'completed';
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  currentRunRate: string;
  targetRuns: number | null;
  lastSeq: number;
}

interface MatchRow {
  id: string;
  title: string;
  format: string;
  team_a: string;
  team_b: string;
  status: 'upcoming' | 'live' | 'completed';
  innings: number;
  batting_team: string;
  bowling_team: string;
  total_runs: number;
  wickets: number;
  legal_balls: number;
  target_runs: number | null;
  last_seq: number;
}

interface BallRow {
  id: number;
  match_id: string;
  seq: number;
  innings: number;
  over_num: number;
  ball_in_over: number;
  striker: string;
  non_striker: string;
  bowler: string;
  runs_off_bat: number;
  extras: number;
  extra_type: ExtraType | null;
  is_legal: boolean;
  is_wicket: boolean;
  wicket_type: string | null;
  dismissed_player: string | null;
  commentary: string | null;
  created_at: Date;
}

function mapMatchRow(row: MatchRow): MatchSummary {
  return {
    id: row.id,
    title: row.title,
    format: row.format,
    teamA: row.team_a,
    teamB: row.team_b,
    status: row.status,
    innings: row.innings,
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    totalRuns: row.total_runs,
    wickets: row.wickets,
    legalBalls: row.legal_balls,
    overs: formatOvers(row.legal_balls),
    currentRunRate: calculateRunRate(row.total_runs, row.legal_balls),
    targetRuns: row.target_runs,
    lastSeq: row.last_seq,
  };
}

export function mapBallRow(row: BallRow): BallRecord {
  return {
    id: Number(row.id),
    matchId: row.match_id,
    seq: row.seq,
    innings: row.innings,
    overNum: row.over_num,
    ballInOver: row.ball_in_over,
    striker: row.striker,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    runsOffBat: row.runs_off_bat,
    extras: row.extras,
    extraType: row.extra_type,
    isLegal: row.is_legal,
    isWicket: row.is_wicket,
    wicketType: row.wicket_type,
    dismissedPlayer: row.dismissed_player,
    commentary: row.commentary,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

export async function listMatches(): Promise<MatchSummary[]> {
  const result = await pool.query<MatchRow>(
    'SELECT * FROM matches ORDER BY (id = \'demo\') DESC, created_at ASC',
  );
  return result.rows.map(mapMatchRow);
}

export async function getMatchById(matchId: string): Promise<MatchSummary | null> {
  const result = await pool.query<MatchRow>('SELECT * FROM matches WHERE id = $1', [matchId]);
  return result.rows[0] ? mapMatchRow(result.rows[0]) : null;
}

export async function getBallsSince(matchId: string, since: number): Promise<BallRecord[]> {
  const result = await pool.query<BallRow>(
    `SELECT * FROM balls
     WHERE match_id = $1 AND seq > $2
     ORDER BY seq ASC`,
    [matchId, since],
  );
  return result.rows.map(mapBallRow);
}

const LINEUPS: Record<string, string[]> = {
  IND: [
    'R. Sharma',
    'Y. Jaiswal',
    'V. Kohli',
    'S. Yadav',
    'R. Pant',
    'H. Pandya',
    'R. Jadeja',
    'A. Patel',
    'K. Yadav',
    'J. Bumrah',
    'A. Singh',
  ],
  AUS: [
    'T. Head',
    'M. Marsh',
    'S. Smith',
    'G. Maxwell',
    'M. Stoinis',
    'T. David',
    'M. Wade',
    'P. Cummins',
    'M. Starc',
    'A. Zampa',
    'J. Hazlewood',
  ],
};

const BOWLERS: Record<string, string[]> = {
  AUS: ['M. Starc', 'J. Hazlewood', 'P. Cummins', 'A. Zampa', 'G. Maxwell', 'M. Stoinis'],
  IND: ['J. Bumrah', 'A. Singh', 'H. Pandya', 'A. Patel', 'K. Yadav', 'R. Jadeja'],
};

interface OutcomeTemplate {
  runsOffBat: number;
  extras: number;
  extraType: ExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  weight: number;
}

const OUTCOMES: OutcomeTemplate[] = [
  { runsOffBat: 0, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null, weight: 28 },
  { runsOffBat: 1, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null, weight: 32 },
  { runsOffBat: 2, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null, weight: 10 },
  { runsOffBat: 4, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null, weight: 13 },
  { runsOffBat: 6, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null, weight: 6 },
  { runsOffBat: 0, extras: 1, extraType: 'wide', isLegal: false, isWicket: false, wicketType: null, weight: 4 },
  { runsOffBat: 1, extras: 1, extraType: 'noball', isLegal: false, isWicket: false, wicketType: null, weight: 2 },
  { runsOffBat: 0, extras: 0, extraType: null, isLegal: true, isWicket: true, wicketType: 'caught', weight: 3 },
  { runsOffBat: 0, extras: 0, extraType: null, isLegal: true, isWicket: true, wicketType: 'bowled', weight: 2 },
];

function pickOutcome(): OutcomeTemplate {
  const totalWeight = OUTCOMES.reduce((sum, o) => sum + o.weight, 0);
  let r = Math.random() * totalWeight;
  for (const outcome of OUTCOMES) {
    r -= outcome.weight;
    if (r <= 0) return outcome;
  }
  return OUTCOMES[0];
}

export function buildDeterministicCommentary(ball: BallRecord): string {
  const overLabel = `${ball.overNum}.${ball.ballInOver}${ball.isLegal ? '' : ball.extraType === 'wide' ? 'w' : 'nb'}`;
  const prefix = `${overLabel} ${ball.bowler} to ${ball.striker}:`;

  if (ball.isWicket) {
    return `${prefix} OUT! ${ball.dismissedPlayer ?? ball.striker} is ${ball.wicketType ?? 'out'}. Big breakthrough!`;
  }
  if (ball.extraType === 'wide') {
    return `${prefix} Wide ball called down the leg side, 1 extra added.`;
  }
  if (ball.extraType === 'noball') {
    return `${prefix} Overstepped! No-ball signaled, ${ball.runsOffBat + ball.extras} runs to the total.`;
  }
  if (ball.runsOffBat === 6) {
    return `${prefix} SIX! Cleanly launched high over the boundary rope.`;
  }
  if (ball.runsOffBat === 4) {
    return `${prefix} FOUR! Threaded past the infield to the fence.`;
  }
  if (ball.runsOffBat === 0) {
    return `${prefix} Dot ball, tight line keeps the batter quiet.`;
  }
  return `${prefix} ${ball.runsOffBat} run${ball.runsOffBat > 1 ? 's' : ''} worked into the gap.`;
}

async function scoreCompletedOver(
  client: pg.PoolClient,
  matchId: string,
  innings: number,
  overNum: number,
): Promise<void> {
  const runsRes = await client.query<{ total: number }>(
    `SELECT COALESCE(SUM(runs_off_bat + extras), 0)::int AS total
     FROM balls
     WHERE match_id = $1 AND innings = $2 AND over_num = $3`,
    [matchId, innings, overNum],
  );
  const totalOverRuns = runsRes.rows[0]?.total ?? 0;

  const predsRes = await client.query<{ id: string; bucket: string }>(
    `SELECT id, bucket FROM predictions
     WHERE match_id = $1 AND innings = $2 AND over_num = $3 AND points IS NULL`,
    [matchId, innings, overNum],
  );

  for (const pred of predsRes.rows) {
    if (!isValidBucket(pred.bucket)) continue;
    const pts = scorePrediction(pred.bucket, totalOverRuns);
    await client.query(
      'UPDATE predictions SET points = $1, scored_at = NOW() WHERE id = $2',
      [pts, pred.id],
    );
  }
}

export interface SimulatedDeliveryResult {
  ball: BallRecord;
  match: MatchSummary;
}

/**
 * Advances the match by one simulated delivery inside a row-locked transaction.
 * Loops seamlessly across overs and innings so the demo match remains live indefinitely.
 */
export async function simulateNextBall(matchId: string): Promise<SimulatedDeliveryResult | null> {
  return withTransaction(async (client) => {
    // Lock match row so concurrent simulator ticks and admin triggers serialize on seq.
    const matchRes = await client.query<MatchRow>(
      'SELECT * FROM matches WHERE id = $1 FOR UPDATE',
      [matchId],
    );
    const match = matchRes.rows[0];
    if (!match) return null;

    let innings = match.innings;
    let battingTeam = match.batting_team;
    let bowlingTeam = match.bowling_team;
    let totalRuns = match.total_runs;
    let wickets = match.wickets;
    let legalBalls = match.legal_balls;
    let targetRuns = match.target_runs;

    const inningsEnded =
      legalBalls >= 120 ||
      wickets >= 10 ||
      (innings === 2 && targetRuns !== null && totalRuns >= targetRuns);

    if (inningsEnded) {
      if (innings === 1) {
        innings = 2;
        targetRuns = totalRuns + 1;
        [battingTeam, bowlingTeam] = [bowlingTeam, battingTeam];
      } else {
        innings = 1;
        targetRuns = null;
        battingTeam = match.team_a;
        bowlingTeam = match.team_b;
      }
      totalRuns = 0;
      wickets = 0;
      legalBalls = 0;
    }

    const lastBallRes = await client.query<BallRow>(
      `SELECT * FROM balls
       WHERE match_id = $1 AND innings = $2
       ORDER BY seq DESC
       LIMIT 1`,
      [matchId, innings],
    );
    const prev = lastBallRes.rows[0];

    const lineup = LINEUPS[battingTeam] ?? LINEUPS.IND;
    const bowlers = BOWLERS[bowlingTeam] ?? BOWLERS.AUS;

    let striker = lineup[0];
    let nonStriker = lineup[1];

    if (prev) {
      striker = prev.striker;
      nonStriker = prev.non_striker;
      if (prev.is_wicket) {
        const nextIdx = Math.min(wickets + 1, lineup.length - 1);
        striker = lineup[nextIdx];
      } else if (prev.runs_off_bat % 2 === 1) {
        [striker, nonStriker] = [nonStriker, striker];
      }
      // Swap ends when a new over begins
      if (prev.is_legal && legalBalls % 6 === 0 && legalBalls > 0) {
        [striker, nonStriker] = [nonStriker, striker];
      }
    }

    const overNum = Math.floor(legalBalls / 6) + 1;
    const bowler = bowlers[(overNum - 1) % bowlers.length];
    const outcome = pickOutcome();

    const newLegalBalls = outcome.isLegal ? legalBalls + 1 : legalBalls;
    const ballInOver = outcome.isLegal
      ? ((newLegalBalls - 1) % 6) + 1
      : (legalBalls % 6) + 1;

    const newTotalRuns = totalRuns + outcome.runsOffBat + outcome.extras;
    const newWickets = outcome.isWicket ? Math.min(10, wickets + 1) : wickets;
    const nextSeq = match.last_seq + 1;
    const dismissedPlayer = outcome.isWicket ? striker : null;

    const draftBall: BallRecord = {
      matchId,
      seq: nextSeq,
      innings,
      overNum,
      ballInOver,
      striker,
      nonStriker,
      bowler,
      runsOffBat: outcome.runsOffBat,
      extras: outcome.extras,
      extraType: outcome.extraType,
      isLegal: outcome.isLegal,
      isWicket: outcome.isWicket,
      wicketType: outcome.wicketType,
      dismissedPlayer,
      commentary: null,
    };
    const fallbackCommentary = buildDeterministicCommentary(draftBall);

    const insertRes = await client.query<BallRow>(
      `INSERT INTO balls (
         match_id, seq, innings, over_num, ball_in_over,
         striker, non_striker, bowler, runs_off_bat, extras,
         extra_type, is_legal, is_wicket, wicket_type, dismissed_player, commentary
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       RETURNING *`,
      [
        matchId,
        nextSeq,
        innings,
        overNum,
        ballInOver,
        striker,
        nonStriker,
        bowler,
        outcome.runsOffBat,
        outcome.extras,
        outcome.extraType,
        outcome.isLegal,
        outcome.isWicket,
        outcome.wicketType,
        dismissedPlayer,
        fallbackCommentary,
      ],
    );

    const updatedMatchRes = await client.query<MatchRow>(
      `UPDATE matches
       SET innings = $2,
           batting_team = $3,
           bowling_team = $4,
           total_runs = $5,
           wickets = $6,
           legal_balls = $7,
           target_runs = $8,
           last_seq = $9,
           status = 'live',
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        matchId,
        innings,
        battingTeam,
        bowlingTeam,
        newTotalRuns,
        newWickets,
        newLegalBalls,
        targetRuns,
        nextSeq,
      ],
    );

    if (outcome.isLegal && newLegalBalls % 6 === 0) {
      await scoreCompletedOver(client, matchId, innings, overNum);
    }

    return {
      ball: mapBallRow(insertRes.rows[0]),
      match: mapMatchRow(updatedMatchRes.rows[0]),
    };
  });
}

export async function updateBallCommentary(
  matchId: string,
  seq: number,
  commentary: string,
): Promise<void> {
  await pool.query(
    'UPDATE balls SET commentary = $3 WHERE match_id = $1 AND seq = $2',
    [matchId, seq, commentary],
  );
}
