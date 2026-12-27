import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { BallRecord } from '../domain/cricket.js';
import type { MatchSummary } from '../services/matchService.js';
import * as matchService from '../services/matchService.js';
import { MatchWsHub } from '../ws/hub.js';

const MOCK_MATCH: MatchSummary = {
  id: 'demo',
  title: 'IND vs AUS',
  format: 'T20',
  teamA: 'IND',
  teamB: 'AUS',
  status: 'live',
  innings: 1,
  battingTeam: 'IND',
  bowlingTeam: 'AUS',
  totalRuns: 12,
  wickets: 1,
  legalBalls: 6,
  overs: '1.0',
  currentRunRate: '12.00',
  targetRuns: null,
  lastSeq: 3,
};

function makeBall(seq: number): BallRecord {
  return {
    matchId: 'demo',
    seq,
    innings: 1,
    overNum: 1,
    ballInOver: seq,
    striker: 'R. Sharma',
    nonStriker: 'V. Kohli',
    bowler: 'M. Starc',
    runsOffBat: 1,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedPlayer: null,
    commentary: `Ball ${seq}`,
  };
}

describe('WebSocket replay ordering', () => {
  let server: http.Server | null = null;
  let hub: MatchWsHub | null = null;

  afterEach(() => {
    vi.restoreAllMocks();
    hub?.close();
    server?.close();
  });

  it('replays missed balls in ascending seq order before live frames without duplicates', async () => {
    vi.spyOn(matchService, 'getMatchById').mockResolvedValue(MOCK_MATCH);
    vi.spyOn(matchService, 'getBallsSince').mockImplementation(async (_id, since) => {
      // Simulate slight DB latency while a live frame arrives concurrently
      await new Promise((r) => setTimeout(r, 25));
      return [makeBall(2), makeBall(3)].filter((b) => b.seq > since);
    });

    server = http.createServer();
    hub = new MatchWsHub(server);

    await new Promise<void>((resolve) => server!.listen(0, resolve));
    const addr = server.address() as { port: number };

    const receivedSeqs: number[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws?matchId=demo&since=1`);

    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => {
        // Broadcast seq 3 (duplicate of replay) and seq 4 (new live frame) while replay is in flight
        hub!.broadcastBall('demo', makeBall(3), MOCK_MATCH);
        hub!.broadcastBall('demo', makeBall(4), MOCK_MATCH);
      });

      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw)) as { type: string; seq: number };
        if (msg.type === 'ball') {
          receivedSeqs.push(msg.seq);
          if (receivedSeqs.length === 3) {
            resolve();
          }
        }
      });

      ws.on('error', reject);
      setTimeout(() => reject(new Error('Timed out waiting for WS messages')), 2000);
    });

    ws.close();
    expect(receivedSeqs).toEqual([2, 3, 4]);
  });
});
