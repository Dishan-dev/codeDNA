import type { RewordPacket, RewordResult, RewordSchema } from './provider.js';

/**
 * Checks a model's JSON answer against the shape CodeDNA asked for before anything uses it:
 * `{ results: [{ id, ...fields }] }`, every id one of the packets', every field a non-empty string
 * within its length. A packet whose answer fails gets a plain problem, and so template wording.
 */

const SHAPE = 'The AI’s answer wasn’t in the shape CodeDNA asked for.';

export function validateRewordResults(raw: unknown, packets: readonly RewordPacket[], schema: RewordSchema): RewordResult[] {
  const results = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { results?: unknown }).results : undefined;
  if (!Array.isArray(results)) return packets.map((packet) => ({ id: packet.id, problem: SHAPE }));
  const wanted = new Set(packets.map((packet) => packet.id));
  const byId = new Map<string, Record<string, unknown>>();
  const repeated = new Set<string>();
  for (const item of results) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const id = (item as { id?: unknown }).id;
    if (typeof id !== 'string' || !wanted.has(id)) continue;
    if (byId.has(id)) repeated.add(id);
    byId.set(id, item as Record<string, unknown>);
  }
  return packets.map((packet): RewordResult => {
    const found = byId.get(packet.id);
    if (!found) return { id: packet.id, problem: 'The AI gave no answer for this one.' };
    // Two answers for one packet: CodeDNA can't tell which is meant, so it uses neither.
    if (repeated.has(packet.id)) return { id: packet.id, problem: SHAPE };
    const fields: Record<string, string> = {};
    for (const [name, field] of Object.entries(schema.fields)) {
      const value = found[name];
      if (typeof value !== 'string' || !value.trim()) return { id: packet.id, problem: SHAPE };
      if (field.maxLength && value.trim().length > field.maxLength) return { id: packet.id, problem: 'The AI’s answer was longer than CodeDNA allows.' };
      fields[name] = value.trim();
    }
    return { id: packet.id, fields };
  });
}
