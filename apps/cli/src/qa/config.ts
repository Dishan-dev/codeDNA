import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runCommand } from './tests-runner.js';
import type { QaContext } from './types.js';

const FILE = 'codedna.config.json';

export interface ExploreLimits {
  maxPages: number;
  maxSteps: number;
}

export const DEFAULT_EXPLORE_LIMITS: ExploreLimits = { maxPages: 10, maxSteps: 24 };

interface QaConfig {
  seed?: string;
  reset?: string;
  runSeed?: number;
  clock?: Date;
  explore?: ExploreLimits;
}

function exploreLimitsOf(value: unknown): ExploreLimits | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`“explore” in ${FILE} needs a JSON object.`);
  const { maxPages, maxSteps } = value as Record<string, unknown>;
  const limit = (name: keyof ExploreLimits, input: unknown, max: number) => {
    if (input === undefined) return DEFAULT_EXPLORE_LIMITS[name];
    if (typeof input !== 'number' || !Number.isInteger(input) || input < 1 || input > max) throw new Error(`“explore.${name}” in ${FILE} needs a whole number from 1 to ${max}.`);
    return input;
  };
  return { maxPages: limit('maxPages', maxPages, 30), maxSteps: limit('maxSteps', maxSteps, 100) };
}

export async function readQaConfig(root: string): Promise<QaConfig> {
  const text = await readFile(join(root, FILE), 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw new Error(`CodeDNA could not read ${FILE}.`);
  });
  if (text === undefined) return {};
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`Check the JSON syntax in ${FILE}.`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${FILE} needs a JSON object.`);
  const { seed, reset, runSeed, clock, explore } = value as Record<string, unknown>;
  const hook = (name: string, command: unknown) => {
    if (command === undefined) return undefined;
    if (typeof command !== 'string' || !command.trim() || command.length > 4000 || /[\r\n]/.test(command)) throw new Error(`“${name}” in ${FILE} needs one shell command.`);
    return command;
  };
  const number = typeof runSeed === 'number' && Number.isInteger(runSeed) && runSeed >= 0 && runSeed <= 0xffffffff ? runSeed : undefined;
  if (runSeed !== undefined && number === undefined) throw new Error(`“runSeed” in ${FILE} needs a whole number from 0 to 4294967295.`);
  const time = typeof clock === 'string' && /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(clock) ? new Date(clock) : undefined;
  if (clock !== undefined && (!time || !Number.isFinite(time.getTime()))) throw new Error(`“clock” in ${FILE} needs an ISO timestamp with a time zone, such as 2030-01-15T10:00:00Z.`);
  const seeding = hook('seed', seed);
  const resetting = hook('reset', reset);
  const limits = exploreLimitsOf(explore);
  return { ...(seeding ? { seed: seeding } : {}), ...(resetting ? { reset: resetting } : {}), ...(number !== undefined ? { runSeed: number } : {}), ...(time ? { clock: time } : {}), ...(limits ? { explore: limits } : {}) };
}

export function seedForRun(runId: string): number {
  let seed = 2166136261;
  for (const character of runId) seed = Math.imul(seed ^ character.charCodeAt(0), 16777619);
  return seed >>> 0;
}

/** A case gets the same values when run alone. After a configured reset, repeat the same inputs. */
export function qaInputSeed(context: Pick<QaContext, 'runSeed' | 'resetBeforeRetry'>, caseId: string, attempt: 0 | 1 = 0): number {
  return seedForRun(JSON.stringify([context.runSeed ?? 0, caseId])) * 2 + (context.resetBeforeRetry ? 0 : attempt);
}

/** Local hooks run only after the runner has shown its plan and received consent. */
export async function prepareTestData(config: QaConfig, context: QaContext): Promise<void> {
  for (const name of ['reset', 'seed'] as const) {
    const shell = config[name];
    if (!shell || context.signal?.aborted) continue;
    const result = await runCommand(shell, [], context.root, context.timeoutMs, context.signal, { shell: true, env: {
      CODEDNA_QA_RUN_SEED: String(context.runSeed),
      CODEDNA_QA_CLOCK: context.clock!.toISOString(),
    } });
    if (!result.stopped && (result.timedOut || result.code !== 0)) {
      throw new Error(`The ${name} command in ${FILE} ${result.timedOut ? 'ran out of time' : 'failed'}. Run it in your project terminal to see the error.`);
    }
  }
}
