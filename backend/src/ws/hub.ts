import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { BallRecord } from '../domain/cricket.js';
import { getBallsSince, getMatchById, type MatchSummary } from '../services/matchService.js';

interface ClientState {
  ws: WebSocket;
  matchId: string;
  replaying: boolean;
  lastSentSeq: number;
  pendingFrames: Array<{ seq?: number; payload: string }>;
}

export class MatchWsHub {
  private wss: WebSocketServer;
  private clientsByMatch = new Map<string, Set<ClientState>>();

  constructor(server: HttpServer) {
    this.wss = new WebSocketServer({ server, path: '/ws' });
    this.wss.on('connection', (ws, req) => {
      void this.handleConnection(ws, req.url || '');
    });
  }

  private async handleConnection(ws: WebSocket, rawUrl: string): Promise<void> {
    const url = new URL(rawUrl, 'http://localhost');
    const matchId = url.searchParams.get('matchId')?.trim() || '';
    const sinceRaw = url.searchParams.get('since') ?? '0';

    if (!matchId) {
      ws.close(1008, 'matchId query parameter is required');
      return;
    }

    if (!/^\d+$/.test(sinceRaw)) {
      ws.close(1008, 'since must be a non-negative integer');
      return;
    }
    const since = Number.parseInt(sinceRaw, 10);

    const match = await getMatchById(matchId);
    if (!match) {
      ws.close(1008, 'Match not found');
      return;
    }

    if (ws.readyState !== WebSocket.OPEN) return;

    const client: ClientState = {
      ws,
      matchId,
      replaying: true,
      lastSentSeq: since,
      pendingFrames: [],
    };

    let set = this.clientsByMatch.get(matchId);
    if (!set) {
      set = new Set();
      this.clientsByMatch.set(matchId, set);
    }
    set.add(client);

    ws.on('close', () => {
      const currentSet = this.clientsByMatch.get(matchId);
      if (currentSet) {
        currentSet.delete(client);
        if (currentSet.size === 0) {
          this.clientsByMatch.delete(matchId);
        }
      }
    });

    try {
      // Replay missed balls before flushing any live frames buffered during the DB query.
      const missed = await getBallsSince(matchId, since);
      if (ws.readyState !== WebSocket.OPEN) return;

      for (const ball of missed) {
        if (ball.seq > client.lastSentSeq) {
          ws.send(JSON.stringify({ type: 'ball', seq: ball.seq, ball, match }));
          client.lastSentSeq = ball.seq;
        }
      }

      for (const frame of client.pendingFrames) {
        if (frame.seq !== undefined && frame.seq <= client.lastSentSeq) {
          continue;
        }
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(frame.payload);
          if (frame.seq !== undefined) {
            client.lastSentSeq = frame.seq;
          }
        }
      }
      client.pendingFrames = [];
      client.replaying = false;
    } catch (err) {
      console.error('WS replay error:', err);
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1011, 'Replay failed');
      }
    }
  }

  private broadcast(matchId: string, payloadObj: Record<string, unknown>, seq?: number): void {
    const clients = this.clientsByMatch.get(matchId);
    if (!clients || clients.size === 0) return;

    const payload = JSON.stringify(payloadObj);
    for (const client of clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;

      if (client.replaying) {
        client.pendingFrames.push({ seq, payload });
        continue;
      }

      if (seq !== undefined && seq <= client.lastSentSeq) {
        continue;
      }

      client.ws.send(payload);
      if (seq !== undefined) {
        client.lastSentSeq = seq;
      }
    }
  }

  broadcastBall(matchId: string, ball: BallRecord, match: MatchSummary): void {
    this.broadcast(
      matchId,
      { type: 'ball', seq: ball.seq, ball, match },
      ball.seq,
    );
  }

  broadcastCommentary(matchId: string, seq: number, commentary: string): void {
    this.broadcast(matchId, { type: 'commentary', matchId, seq, commentary });
  }

  broadcastChat(
    matchId: string,
    message: { id: number; userId: string; userName: string; text: string; createdAt: string },
  ): void {
    this.broadcast(matchId, { type: 'chat', matchId, message });
  }

  close(): void {
    this.wss.close();
  }
}
