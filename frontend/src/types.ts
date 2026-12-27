export type UserRole = 'fan' | 'admin';

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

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
  extraType: 'wide' | 'noball' | 'bye' | 'legbye' | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  dismissedPlayer: string | null;
  commentary: string | null;
  createdAt?: string;
}

export type OverBucket = '0-5' | '6-10' | '11+';

export interface PredictionRecord {
  id: number;
  innings: number;
  over: number;
  bucket: OverBucket;
  points: number | null;
  createdAt?: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  score: number;
  predictionsCount: number;
}

export interface ChatMessage {
  id: number;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}
