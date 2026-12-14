'use client';
import { useCallback, useEffect, useState } from 'react';
import type { AiAsk, AiAskResult, ExplainAsk, ExplainResult, RepoBundle } from '@codedna/shared';

/**
 * Explicit tutor requests can use the local CLI or the deployment's hosted AI service.
 * Automatic wording uses the local CLI after the learner enables it.
 */
export interface AiState {
  /** The learner switched the helper on (kept in this browser). */
  on: boolean;
  setOn: (on: boolean) => void;
  /** Whether the tutor is available or needs setup. */
  where: 'checking' | 'ready' | 'no-key' | 'hosted';
  /** Why it isn't ready, from the CLI. */
  reason?: string;
  model?: string;
  /** Who the helper's requests go to, e.g. "Anthropic" or "Google Gemini". */
  provider?: string;
  ask: (ask: AiAsk) => Promise<AiAskResult>;
  /**
   * AI wording: file summaries and broken-report causes, reworded from engine facts. Its own
   * switch (off by default); `provider` says where the facts go when it is on.
   */
  wording: { on: boolean; setOn: (on: boolean) => void; provider?: string; reason?: string };
  /** Rewords one packet; undefined when wording is off or can't run here. */
  explain: (ask: ExplainAsk) => Promise<ExplainResult | undefined>;
}

const WORDING_KEY = 'codedna:ai-wording';
const wordingListeners = new Set<(on: boolean) => void>();
/**
 * Answers already fetched this visit, by repo, code revision and ask, so opening a card again
 * doesn't ask again. Template answers (AI off, limit reached) aren't kept, so a later visit to the
 * card can still get AI wording; the CLI keeps the lasting cache on disk.
 */
const answers = new Map<string, Promise<ExplainResult | undefined>>();

const ON_KEY = 'codedna:ai-on';
const listeners = new Set<(on: boolean) => void>();

function readOn(): boolean {
  try {
    return window.localStorage.getItem(ON_KEY) === '1';
  } catch {
    return false;
  }
}

export function useAi(bundle: RepoBundle): AiState {
  const [on, setOnState] = useState(false);
  const [status, setStatus] = useState<{ where: AiState['where']; reason?: string; model?: string; provider?: string; wording?: { enabled: boolean; provider?: string; reason?: string } }>({ where: 'checking' });
  const [wordingOn, setWordingOn] = useState(false);
  const [token, setToken] = useState<string>();
  const local = bundle.source === 'local';

  useEffect(() => {
    setOnState(readOn());
    try {
      setWordingOn(window.localStorage.getItem(WORDING_KEY) === '1');
    } catch {
      // Off.
    }
    const listener = (value: boolean) => setOnState(value);
    const wordingListener = (value: boolean) => setWordingOn(value);
    listeners.add(listener);
    wordingListeners.add(wordingListener);
    return () => {
      listeners.delete(listener);
      wordingListeners.delete(wordingListener);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const id = encodeURIComponent(bundle.id);
    void (async () => {
      if (!local) {
        const response = await fetch(`/api/ai/${id}`, { cache: 'no-store' }).catch(() => undefined);
        const info = response?.ok ? (await response.json().catch(() => ({}))) as { enabled?: boolean; model?: string; provider?: string } : {};
        if (!active) return;
        setToken(undefined);
        setStatus(info.enabled && info.model && info.provider
          ? { where: 'ready', model: info.model, provider: info.provider }
          : { where: 'hosted' });
        return;
      }
      const [response, session] = await Promise.all([
        fetch(`/api/local/ai/${id}`, { cache: 'no-store' }).catch(() => undefined),
        fetch(`/api/local/qa-session/${id}`, { cache: 'no-store' }).catch(() => undefined),
      ]);
      if (!active) return;
      if (!response?.ok) return setStatus({ where: 'no-key', reason: 'This version of CodeDNA has no AI helper. Update it and run “codedna” again.' });
      const value = (await response.json().catch(() => ({}))) as { enabled?: boolean; reason?: string; model?: string; provider?: string; wording?: { enabled: boolean; provider?: string; reason?: string } };
      const body = session?.ok ? ((await session.json().catch(() => ({}))) as { token?: unknown }) : {};
      if (!active) return;
      const sessionToken = typeof body.token === 'string' ? body.token : undefined;
      const wording = value.wording ? { wording: value.wording } : {};
      setToken(sessionToken);
      if (value.enabled && sessionToken) {
        setStatus({ where: 'ready', ...(value.model ? { model: value.model } : {}), ...(value.provider ? { provider: value.provider } : {}), ...wording });
      } else {
        const reason = value.enabled ? 'CodeDNA could not open an AI session. Reload this page while CodeDNA is running.' : value.reason;
        setStatus({ where: 'no-key', ...(reason ? { reason } : {}), ...wording });
      }
    })();
    return () => {
      active = false;
    };
  }, [bundle.id, local]);

  const setOn = useCallback((value: boolean) => {
    try {
      window.localStorage.setItem(ON_KEY, value ? '1' : '0');
    } catch {
      // Stays for this visit only.
    }
    listeners.forEach((listener) => listener(value));
  }, []);

  const ask = useCallback(
    async (value: AiAsk): Promise<AiAskResult> => {
      if (status.where !== 'ready' || (local && !token)) return { problem: status.reason ?? 'The AI helper is unavailable right now.' };
      const id = encodeURIComponent(bundle.id);
      const endpoint = local ? `/api/local/ai/${id}` : bundle.source === 'github' ? `/api/github/bundle/${id}` : `/api/ai/${id}`;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(local && token ? { 'X-CodeDNA-Token': token } : {}) },
        body: JSON.stringify(local ? value : { ask: value, consent: true, snapshotId: bundle.plan.snapshotId, revision: bundle.revision ?? null }),
      }).catch(() => undefined);
      if (!response) return { problem: local ? 'CodeDNA on your computer didn’t answer. Is it still running?' : 'The hosted AI helper didn’t answer. Try again in a moment.' };
      const body = (await response.json().catch(() => ({}))) as { text?: unknown; error?: unknown; source?: unknown; reason?: unknown; reference?: { file?: unknown; line?: unknown } };
      if (response.ok && typeof body.text === 'string') {
        const source = body.source === 'template' || body.source === 'ai' || body.source === 'cache' ? body.source : undefined;
        const reference = typeof body.reference?.file === 'string' && typeof body.reference.line === 'number' && Number.isSafeInteger(body.reference.line) && body.reference.line > 0
          ? { file: body.reference.file, line: body.reference.line } : undefined;
        return { text: body.text, ...(source ? { source } : {}), ...(typeof body.reason === 'string' ? { reason: body.reason } : {}), ...(reference ? { reference } : {}) };
      }
      return { problem: typeof body.error === 'string' ? body.error : 'The AI helper couldn’t answer.' };
    },
    [bundle.id, bundle.plan.snapshotId, bundle.revision, bundle.source, local, status.where, status.reason, token],
  );

  const setWording = useCallback((value: boolean) => {
    try {
      window.localStorage.setItem(WORDING_KEY, value ? '1' : '0');
    } catch {
      // Stays for this visit only.
    }
    wordingListeners.forEach((listener) => listener(value));
  }, []);

  const wordingReady = wordingOn && !!status.wording?.enabled && !!token;
  const explain = useCallback(
    (value: ExplainAsk): Promise<ExplainResult | undefined> => {
      if (!wordingReady || !token) return Promise.resolve(undefined);
      const key = `${bundle.id}@${bundle.revision ?? ''}:${bundle.plan.snapshotId}:${JSON.stringify(value)}`;
      let answer = answers.get(key);
      if (!answer) {
        answer = fetch(`/api/local/explain/${encodeURIComponent(bundle.id)}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CodeDNA-Token': token }, body: JSON.stringify(value) })
          .then(async (response) => (response.ok ? ((await response.json()) as ExplainResult) : undefined))
          .catch(() => undefined)
          .then((result) => {
            if (!result || result.source === 'template') answers.delete(key);
            return result;
          });
        answers.set(key, answer);
      }
      return answer;
    },
    [bundle.id, bundle.revision, bundle.plan.snapshotId, token, wordingReady],
  );

  const { wording: wordingStatus, ...rest } = status;
  return {
    on,
    setOn,
    ...rest,
    ask,
    wording: { on: wordingOn, setOn: setWording, ...(wordingStatus?.provider ? { provider: wordingStatus.provider } : {}), ...(wordingStatus && !wordingStatus.enabled && wordingStatus.reason ? { reason: wordingStatus.reason } : {}) },
    explain,
  };
}
