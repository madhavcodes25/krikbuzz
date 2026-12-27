export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';
export type OverBucket = '0-5' | '6-10' | '11+';

export interface BallRecord {
  id?: number;
  matchId: string;
  seq: number;
  innings: number;
  overNum: number;
  ballInOver: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  runsOffBat: number;
  extras: number;
  extraType: ExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  dismissedPlayer: string | null;
  commentary: string | null;
  createdAt?: string;
}

export interface ScoreboardSummary {
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  currentRunRate: string;
}

/**
 * Formats legal deliveries as cricket overs notation ("4.3" = 4 completed overs + 3 legal balls).
 * Wides and no-balls are excluded from legalBalls by the caller.
 */
export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / 6);
  const remainder = safeBalls % 6;
  return `${completedOvers}.${remainder}`;
}

/**
 * Computes current run rate (runs per 6 legal balls). Returns "0.00" when no legal balls bowled.
 */
export function calculateRunRate(totalRuns: number, legalBalls: number): string {
  if (legalBalls <= 0) return '0.00';
  return ((totalRuns / legalBalls) * 6).toFixed(2);
}

/**
 * Aggregates scoreboard totals from a list of balls for the active innings.
 * Wides and no-balls add runs/extras but never advance legalBalls.
 */
export function computeScoreboard(
  balls: ReadonlyArray<Pick<BallRecord, 'runsOffBat' | 'extras' | 'isLegal' | 'isWicket'>>,
): ScoreboardSummary {
  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const ball of balls) {
    totalRuns += ball.runsOffBat + ball.extras;
    if (ball.isWicket) wickets += 1;
    if (ball.isLegal) legalBalls += 1;
  }

  return {
    totalRuns,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    currentRunRate: calculateRunRate(totalRuns, legalBalls),
  };
}

const BUCKET_ORDER: readonly OverBucket[] = ['0-5', '6-10', '11+'];

export function isValidBucket(value: string): value is OverBucket {
  return value === '0-5' || value === '6-10' || value === '11+';
}

export function bucketForRuns(runsInOver: number): OverBucket {
  if (runsInOver <= 5) return '0-5';
  if (runsInOver <= 10) return '6-10';
  return '11+';
}

/**
 * Scores an over-runs prediction: 10 pts for exact bucket match, 3 pts for adjacent bucket, 0 otherwise.
 */
export function scorePrediction(predicted: OverBucket, actualRunsInOver: number): number {
  const actual = bucketForRuns(actualRunsInOver);
  const diff = Math.abs(BUCKET_ORDER.indexOf(predicted) - BUCKET_ORDER.indexOf(actual));
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

/**
 * Returns true once the target over has started (or belongs to a completed innings).
 * Innings 1 starts with legalBalls = 0; Over 1 is active as soon as the match is live,
 * so users predict upcoming overs (over > currentOver).
 */
export function isOverLocked(
  currentInnings: number,
  currentLegalBalls: number,
  targetInnings: number,
  targetOver: number,
): boolean {
  if (targetInnings < currentInnings) return true;
  if (targetInnings > currentInnings) return false;
  const currentOver = Math.floor(currentLegalBalls / 6) + 1;
  return targetOver <= currentOver;
}
