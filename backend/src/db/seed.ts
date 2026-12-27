import { fileURLToPath } from 'node:url';
import { hashPassword } from '../auth/password.js';
import { pool, withTransaction } from './pool.js';
import { computeScoreboard } from '../domain/cricket.js';

interface SeedBall {
  seq: number;
  innings: number;
  overNum: number;
  ballInOver: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  runsOffBat: number;
  extras: number;
  extraType: 'wide' | 'noball' | 'bye' | 'legbye' | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  dismissedPlayer: string | null;
  commentary: string;
}

const INITIAL_DEMO_BALLS: SeedBall[] = [
  {
    seq: 1,
    innings: 1,
    overNum: 1,
    ballInOver: 1,
    striker: 'R. Sharma',
    nonStriker: 'Y. Jaiswal',
    bowler: 'M. Starc',
    runsOffBat: 0,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedPlayer: null,
    commentary: '1.1 M. Starc to R. Sharma: Full on off stump, defended solidly back down the pitch.',
  },
  {
    seq: 2,
    innings: 1,
    overNum: 1,
    ballInOver: 2,
    striker: 'R. Sharma',
    nonStriker: 'Y. Jaiswal',
    bowler: 'M. Starc',
    runsOffBat: 4,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedPlayer: null,
    commentary: '1.2 M. Starc to R. Sharma: Cracked through extra cover for four! Crisp timing.',
  },
  {
    seq: 3,
    innings: 1,
    overNum: 1,
    ballInOver: 2,
    striker: 'R. Sharma',
    nonStriker: 'Y. Jaiswal',
    bowler: 'M. Starc',
    runsOffBat: 0,
    extras: 1,
    extraType: 'wide',
    isLegal: false,
    isWicket: false,
    wicketType: null,
    dismissedPlayer: null,
    commentary: '1.2w M. Starc to R. Sharma: Sprayed down the leg side, called wide.',
  },
  {
    seq: 4,
    innings: 1,
    overNum: 1,
    ballInOver: 3,
    striker: 'R. Sharma',
    nonStriker: 'Y. Jaiswal',
    bowler: 'M. Starc',
    runsOffBat: 1,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedPlayer: null,
    commentary: '1.3 M. Starc to R. Sharma: Tucked off the pads to deep square leg for a single.',
  },
  {
    seq: 5,
    innings: 1,
    overNum: 1,
    ballInOver: 4,
    striker: 'Y. Jaiswal',
    nonStriker: 'R. Sharma',
    bowler: 'M. Starc',
    runsOffBat: 6,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedPlayer: null,
    commentary: '1.4 M. Starc to Y. Jaiswal: Short and pulled effortlessly over deep fine leg for six!',
  },
  {
    seq: 6,
    innings: 1,
    overNum: 1,
    ballInOver: 5,
    striker: 'Y. Jaiswal',
    nonStriker: 'R. Sharma',
    bowler: 'M. Starc',
    runsOffBat: 0,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: true,
    wicketType: 'caught',
    dismissedPlayer: 'Y. Jaiswal',
    commentary: '1.5 M. Starc to Y. Jaiswal: OUT! Top edge on the pull and taken safely at mid-on.',
  },
  {
    seq: 7,
    innings: 1,
    overNum: 1,
    ballInOver: 6,
    striker: 'V. Kohli',
    nonStriker: 'R. Sharma',
    bowler: 'M. Starc',
    runsOffBat: 1,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedPlayer: null,
    commentary: '1.6 M. Starc to V. Kohli: Driven firmly to mid-off for a quick single to get off the mark.',
  },
];

export async function seedDatabase(): Promise<void> {
  const fanHash = await hashPassword('fan12345');
  const adminHash = await hashPassword('admin12345');

  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ($1, $2, $3, 'fan')
       ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name`,
      ['fan@krikbuzz.live', fanHash, 'Aarav Fan'],
    );

    await client.query(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ($1, $2, $3, 'admin')
       ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name`,
      ['admin@krikbuzz.live', adminHash, 'Match Ops Admin'],
    );

    const summary = computeScoreboard(INITIAL_DEMO_BALLS);

    await client.query(
      `INSERT INTO matches (
         id, title, format, team_a, team_b, status, innings,
         batting_team, bowling_team, total_runs, wickets, legal_balls, last_seq
       )
       VALUES ('demo', 'IND vs AUS — 1st T20I', 'T20', 'IND', 'AUS', 'live', 1,
               'IND', 'AUS', $1, $2, $3, $4)
       ON CONFLICT (id) DO NOTHING`,
      [summary.totalRuns, summary.wickets, summary.legalBalls, INITIAL_DEMO_BALLS.length],
    );

    const existingBalls = await client.query(
      'SELECT COUNT(*)::int AS cnt FROM balls WHERE match_id = $1',
      ['demo'],
    );

    if (existingBalls.rows[0]?.cnt === 0) {
      for (const b of INITIAL_DEMO_BALLS) {
        await client.query(
          `INSERT INTO balls (
             match_id, seq, innings, over_num, ball_in_over,
             striker, non_striker, bowler, runs_off_bat, extras,
             extra_type, is_legal, is_wicket, wicket_type, dismissed_player, commentary
           )
           VALUES ('demo', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
           ON CONFLICT (match_id, seq) DO NOTHING`,
          [
            b.seq,
            b.innings,
            b.overNum,
            b.ballInOver,
            b.striker,
            b.nonStriker,
            b.bowler,
            b.runsOffBat,
            b.extras,
            b.extraType,
            b.isLegal,
            b.isWicket,
            b.wicketType,
            b.dismissedPlayer,
            b.commentary,
          ],
        );
      }
    }
  });
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  seedDatabase()
    .then(() => {
      console.log('Seed complete.');
      return pool.end();
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
