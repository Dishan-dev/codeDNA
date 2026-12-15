export const JSON_LINES = 'application/x-ndjson';

export async function* readJsonLines<T>(response: Response): AsyncGenerator<T> {
  if (!response.body) throw new Error('Expected a response stream.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) yield JSON.parse(line) as T;
      if (done) {
        if (buffer.trim()) yield JSON.parse(buffer) as T;
        return;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
