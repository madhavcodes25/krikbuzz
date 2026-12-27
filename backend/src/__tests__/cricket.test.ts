import { describe, expect, it } from 'vitest';
import {
  calculateRunRate,
  computeScoreboard,
  formatOvers,
  isOverLocked,
  scorePrediction,
} from '../domain/cricket.js';

describe('cricket legal-ball math and prediction scoring', () => {
  it('formats overs from legal balls only', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(19)).toBe('3.1');
  });

  it('ignores wides and no-balls in legal ball count while counting their runs', () => {
    const summary = computeScoreboard([
      { runsOffBat: 4, extras: 0, isLegal: true, isWicket: false },
      { runsOffBat: 0, extras: 1, isLegal: false, isWicket: false },
      { runsOffBat: 2, extras: 1, isLegal: false, isWicket: false },
      { runsOffBat: 0, extras: 0, isLegal: true, isWicket: true },
    ]);

    expect(summary.totalRuns).toBe(8);
    expect(summary.wickets).toBe(1);
    expect(summary.legalBalls).toBe(2);
    expect(summary.overs).toBe('0.2');
    expect(summary.currentRunRate).toBe(calculateRunRate(8, 2));
    expect(summary.currentRunRate).toBe('24.00');
  });

  it('scores exact bucket as 10, adjacent as 3, and distant as 0', () => {
    expect(scorePrediction('0-5', 4)).toBe(10);
    expect(scorePrediction('0-5', 8)).toBe(3);
    expect(scorePrediction('0-5', 14)).toBe(0);

    expect(scorePrediction('6-10', 6)).toBe(10);
    expect(scorePrediction('6-10', 2)).toBe(3);
    expect(scorePrediction('6-10', 12)).toBe(3);

    expect(scorePrediction('11+', 15)).toBe(10);
    expect(scorePrediction('11+', 9)).toBe(3);
    expect(scorePrediction('11+', 0)).toBe(0);
  });

  it('locks predictions once the target over has started', () => {
    // At legalBalls = 6, Over 1 is complete and Over 2 has started.
    expect(isOverLocked(1, 6, 1, 1)).toBe(true);
    expect(isOverLocked(1, 6, 1, 2)).toBe(true);
    expect(isOverLocked(1, 6, 1, 3)).toBe(false);
    expect(isOverLocked(2, 0, 1, 19)).toBe(true);
    expect(isOverLocked(1, 12, 2, 1)).toBe(false);
  });
});
