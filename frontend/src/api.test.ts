import { describe, expect, it } from 'vitest';
import { ApiError } from './api';

describe('ApiError', () => {
  it('preserves HTTP status and message', () => {
    const err = new ApiError(422, 'Message rejected');
    expect(err.status).toBe(422);
    expect(err.message).toBe('Message rejected');
    expect(err).toBeInstanceOf(Error);
  });
});
