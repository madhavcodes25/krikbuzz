import { config } from '../config.js';
import { pool } from '../db/pool.js';
import type { BallRecord } from '../domain/cricket.js';
import { buildDeterministicCommentary, getMatchById } from './matchService.js';

const ABUSIVE_PATTERNS: RegExp[] = [
  /\b(fuck|fucking|shit|bitch|asshole|bastard|dick|cunt|slut|whore)\b/i,
  /\b(kill yourself|kys|die in a fire|go die)\b/i,
  /\b(faggot|nigger|retard|chink|spic|kike)\b/i,
  /\b(hate\s+all\s+\w+|terrorist\s+scum)\b/i,
];

export interface ModerationResult {
  flagged: boolean;
  reason?: string;
}

function getLlmConfig(): { apiKey: string; model: string; baseUrl: string } | null {
  if (config.geminiApiKey) {
    return {
      apiKey: config.geminiApiKey,
      model: config.geminiModel,
      baseUrl: config.geminiBaseUrl,
    };
  }
  if (config.openAiApiKey) {
    return {
      apiKey: config.openAiApiKey,
      model: config.openAiModel,
      baseUrl: config.openAiBaseUrl,
    };
  }
  return null;
}

async function callLlmChat(
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number = 140,
): Promise<string | null> {
  const llm = getLlmConfig();
  if (!llm) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);

  try {
    const response = await fetch(`${llm.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${llm.apiKey}`,
      },
      body: JSON.stringify({
        model: llm.model,
        temperature: 0.2,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) return null;
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function moderateChatMessage(text: string): Promise<ModerationResult> {
  for (const pattern of ABUSIVE_PATTERNS) {
    if (pattern.test(text)) {
      return { flagged: true, reason: 'Message contains abusive or toxic language' };
    }
  }

  if (!getLlmConfig()) {
    return { flagged: false };
  }

  const verdict = await callLlmChat(
    'You are a sports chat moderator. Reply ONLY with "FLAGGED" if the message contains harassment, hate speech, slurs, threats, or severe profanity; otherwise reply ONLY with "OK".',
    text,
    10,
  );

  if (verdict && verdict.toUpperCase().startsWith('FLAGGED')) {
    return { flagged: true, reason: 'Message flagged by AI moderation' };
  }

  return { flagged: false };
}

export async function generateGroundedCommentary(ball: BallRecord): Promise<string> {
  const structuredFacts = {
    over: `${ball.overNum}.${ball.ballInOver}`,
    bowler: ball.bowler,
    striker: ball.striker,
    nonStriker: ball.nonStriker,
    runsOffBat: ball.runsOffBat,
    extras: ball.extras,
    extraType: ball.extraType,
    isLegal: ball.isLegal,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedPlayer: ball.dismissedPlayer,
  };

  const llmLine = await callLlmChat(
    'You are a concise cricket broadcast commentator. Write ONE crisp sentence (max 22 words) describing ONLY the delivery facts provided. Never invent scores, speeds, or match context not in the JSON.',
    JSON.stringify(structuredFacts),
    60,
  );

  return llmLine || buildDeterministicCommentary(ball);
}

interface BatterAggregate {
  batter: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
}

interface BowlerAggregate {
  bowler: string;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
}

export async function answerMatchQuestion(
  matchId: string,
  question: string,
): Promise<string> {
  const match = await getMatchById(matchId);
  if (!match) {
    return 'I cannot answer because that match was not found.';
  }

  const [battingRes, bowlingRes, recentRes] = await Promise.all([
    pool.query<{
      striker: string;
      runs: number;
      balls: number;
      fours: number;
      sixes: number;
    }>(
      `SELECT striker,
              COALESCE(SUM(runs_off_bat), 0)::int AS runs,
              COUNT(*) FILTER (WHERE is_legal)::int AS balls,
              COUNT(*) FILTER (WHERE runs_off_bat = 4)::int AS fours,
              COUNT(*) FILTER (WHERE runs_off_bat = 6)::int AS sixes
       FROM balls
       WHERE match_id = $1 AND innings = $2
       GROUP BY striker
       ORDER BY runs DESC, balls ASC`,
      [matchId, match.innings],
    ),
    pool.query<{
      bowler: string;
      legal_balls: number;
      runs_conceded: number;
      wickets: number;
    }>(
      `SELECT bowler,
              COUNT(*) FILTER (WHERE is_legal)::int AS legal_balls,
              COALESCE(SUM(runs_off_bat + extras) FILTER (WHERE extra_type IS DISTINCT FROM 'bye' AND extra_type IS DISTINCT FROM 'legbye'), 0)::int AS runs_conceded,
              COUNT(*) FILTER (WHERE is_wicket)::int AS wickets
       FROM balls
       WHERE match_id = $1 AND innings = $2
       GROUP BY bowler
       ORDER BY wickets DESC, runs_conceded ASC`,
      [matchId, match.innings],
    ),
    pool.query<{
      seq: number;
      over_num: number;
      ball_in_over: number;
      striker: string;
      bowler: string;
      runs_off_bat: number;
      extras: number;
      extra_type: string | null;
      is_wicket: boolean;
      commentary: string | null;
    }>(
      `SELECT seq, over_num, ball_in_over, striker, bowler, runs_off_bat, extras, extra_type, is_wicket, commentary
       FROM balls
       WHERE match_id = $1
       ORDER BY seq DESC
       LIMIT 6`,
      [matchId],
    ),
  ]);

  const batters: BatterAggregate[] = battingRes.rows.map((r) => ({
    batter: r.striker,
    runs: r.runs,
    balls: r.balls,
    fours: r.fours,
    sixes: r.sixes,
  }));

  const bowlers: BowlerAggregate[] = bowlingRes.rows.map((r) => ({
    bowler: r.bowler,
    legalBalls: r.legal_balls,
    runsConceded: r.runs_conceded,
    wickets: r.wickets,
  }));

  const facts = {
    match: {
      title: match.title,
      innings: match.innings,
      battingTeam: match.battingTeam,
      bowlingTeam: match.bowlingTeam,
      score: `${match.totalRuns}/${match.wickets}`,
      overs: match.overs,
      currentRunRate: match.currentRunRate,
      targetRuns: match.targetRuns,
    },
    currentInningsBatting: batters,
    currentInningsBowling: bowlers,
    recentBalls: recentRes.rows,
  };

  const llmAnswer = await callLlmChat(
    'You are a strictly grounded cricket stats assistant. Answer the user question using ONLY the provided JSON match facts. Never invent stats, players, or historical records. If the provided JSON does not contain enough information to answer, explicitly say: "I cannot answer that from the stored match data."',
    `Facts:\n${JSON.stringify(facts)}\n\nQuestion: ${question}`,
    200,
  );

  if (llmAnswer) return llmAnswer;

  return deterministicMatchAnswer(question, facts);
}

function deterministicMatchAnswer(
  question: string,
  facts: {
    match: {
      title: string;
      innings: number;
      battingTeam: string;
      bowlingTeam: string;
      score: string;
      overs: string;
      currentRunRate: string;
      targetRuns: number | null;
    };
    currentInningsBatting: BatterAggregate[];
    currentInningsBowling: BowlerAggregate[];
    recentBalls: Array<{ commentary: string | null }>;
  },
): string {
  const q = question.toLowerCase();

  if (/\b(score|runs|wickets|overs|run rate|crr|target|status)\b/.test(q)) {
    const targetText =
      facts.match.targetRuns !== null ? ` Target is ${facts.match.targetRuns}.` : '';
    return `${facts.match.battingTeam} are ${facts.match.score} in ${facts.match.overs} overs (Innings ${facts.match.innings}, CRR ${facts.match.currentRunRate}).${targetText}`;
  }

  if (/\b(top|best|leading|highest).*(bat|batter|batsman|scorer|runs)\b/.test(q) || /\bwho.*most runs\b/.test(q)) {
    const top = facts.currentInningsBatting[0];
    if (!top) return 'I cannot answer that from the stored match data — no batting deliveries recorded yet.';
    return `${top.batter} leads the current innings with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes).`;
  }

  if (/\b(top|best|leading).*(bowl|bowler|wickets)\b/.test(q) || /\bwho.*most wickets\b/.test(q)) {
    const top = facts.currentInningsBowling[0];
    if (!top) return 'I cannot answer that from the stored match data — no bowling deliveries recorded yet.';
    return `${top.bowler} has ${top.wickets} wicket${top.wickets === 1 ? '' : 's'} for ${top.runsConceded} runs in ${Math.floor(top.legalBalls / 6)}.${top.legalBalls % 6} overs.`;
  }

  if (/\b(last ball|latest|recent)\b/.test(q)) {
    const latest = facts.recentBalls[0]?.commentary;
    return latest
      ? `Latest delivery: ${latest}`
      : 'I cannot answer that from the stored match data — no deliveries recorded yet.';
  }

  return 'I cannot answer that from the stored match data. Try asking about the current score, run rate, top batter, top bowler, or latest ball.';
}
