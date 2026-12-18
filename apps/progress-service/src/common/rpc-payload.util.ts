export function unwrapRpcPayload<T>(payload: unknown): T {
  if (typeof payload !== 'object' || payload === null) {
    return {} as T;
  }

  if ('data' in payload) {
    const data = (payload as { data?: unknown }).data;
    return typeof data === 'object' && data !== null ? (data as T) : ({} as T);
  }

  return payload as T;
}
