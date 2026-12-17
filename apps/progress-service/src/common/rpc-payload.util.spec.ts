import { describe, expect, it } from 'bun:test';
import { unwrapRpcPayload } from './rpc-payload.util';

describe('unwrapRpcPayload', () => {
  it('unwraps data from the gateway RPC envelope', () => {
    expect(unwrapRpcPayload<{ userId: string }>({
      meta: {},
      data: { userId: 'student-1' },
    })).toEqual({ userId: 'student-1' });
  });

  it('continues to accept a direct payload', () => {
    expect(unwrapRpcPayload<{ userId: string }>({ userId: 'student-1' })).toEqual({
      userId: 'student-1',
    });
  });
});
