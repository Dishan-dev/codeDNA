'use client';
import Link from 'next/link';
import { useMemo } from 'react';
import { Icon, type IconName } from '@codedna/learn-ui';
import { composeFileSummary, type FileLayer, type FileRole, type Gate } from '@codedna/shared';
import { filePurpose, tripGate } from '@/lib/flow-model';
import { cn } from '@/lib/utils';
import { AiWording } from './ai-wording';
import { Glossed } from './glossary';
import { useRepo } from './repo-shell';
import { ButtonLink, Card, PageMessage, focus } from './ui';

const LAYER: Record<FileLayer, { label: string; icon: IconName; about: string }> = {
  screen: { label: 'Screen', icon: 'screen', about: 'Runs in the browser: what people see and press.' },
  server: { label: 'Server', icon: 'server', about: 'Runs on the server, out of sight.' },
  database: { label: 'Database', icon: 'database', about: 'Talks to the database.' },
  shared: { label: 'Shared', icon: 'logic', about: 'Helper code used by other files.' },
};

function Names({ title, names }: { title: string; names: string[] }) {
  return (
    <div>
      <h2 className="text-[13px] font-semibold uppercase tracking-[0.1em] text-muted">{title}</h2>
      {names.length ? (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {names.map((name) => (
            <li key={name} className="rounded-full border border-line bg-surface-2 px-2.5 py-0.5 font-mono text-[12.5px] text-ink">
              {name === '…' ? 'and more CodeDNA couldn’t follow' : name}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[13.5px] text-muted">Nothing CodeDNA could read.</p>
      )}
    </div>
  );
}

/** The file card: "What is this file for?" Its layer, the flows it is in, its data in and out, and its gates. */
export function FileCard({ path }: { path: string }) {
  const { bundle, base } = useRepo();
  const features = useMemo(() => bundle.features.filter((feature) => feature.steps.some((step) => step.code.path === path)), [bundle.features, path]);
  const role: FileRole | undefined = useMemo(() => {
    const saved = bundle.fileRoles?.find((item) => item.path === path);
    if (saved) return saved;
    if (!features.length) return undefined;
    // Bundles from before 2.1: work it out from the steps.
    const steps = features.flatMap((feature) => feature.steps.filter((step) => step.code.path === path));
    const layer: FileLayer = steps.some((step) => step.stage === 'server' || step.stage === 'response') || /(?:route|actions?)\.[jt]s$/.test(path) ? 'server' : /\.[jt]sx$/.test(path) ? 'screen' : 'shared';
    const names = (side: 'in' | 'out') => [...new Set(steps.flatMap((step) => (step.data?.[side] ?? []).map((item) => item.name)))];
    return { path, layer, caption: filePurpose(path, layer === 'shared' ? 'server' : layer), featureIds: features.map((feature) => feature.id), receives: names('in'), passes: names('out') };
  }, [bundle.fileRoles, features, path]);
  const gates = useMemo(() => {
    const seen = new Set<string>();
    const found: Gate[] = [];
    for (const feature of features)
      for (const gate of feature.gates ?? []) {
        const key = `${gate.code.path}:${gate.code.highlightLine}`;
        if (gate.code.path !== path || gate.kind === 'database' || seen.has(key)) continue;
        seen.add(key);
        found.push(gate);
      }
    return found;
  }, [features, path]);

  if (!role) {
    const file = bundle.files?.find((item) => item.path === path);
    if (file) {
      return (
        <div className="max-w-4xl">
          <ButtonLink href={`${base}/learn`} variant="quiet" icon="back" className="-ml-2 text-sm text-muted">Back to Learn</ButtonLink>
          <Card className="mt-3 space-y-3">
            <h1 className="break-all font-mono text-2xl font-semibold text-ink">{file.path}</h1>
            <p className="text-sm text-muted">{file.lines} {file.lines === 1 ? 'line' : 'lines'}</p>
            <p className="text-[15px] text-ink">Open this path in your project to read the code.</p>
          </Card>
        </div>
      );
    }
    return (
      <PageMessage title="CodeDNA has no card for this file">
        <p>No flow passes through it, or the code changed since this link was made.</p>
        <ButtonLink href={`${base}/code`} className="mt-6">
          See all code
        </ButtonLink>
      </PageMessage>
    );
  }
  const layer = LAYER[role.layer];
  // Bundles from before plain summaries existed: put the sentence together here, the same way.
  const summary = role.summary ?? composeFileSummary(role.path, bundle.features, role.layer);
  const flows = role.featureIds.map((id) => bundle.features.find((feature) => feature.id === id)).filter((feature) => !!feature);

  return (
    <div className="max-w-4xl">
      <ButtonLink href={base} variant="quiet" icon="back" className="-ml-2 text-sm text-muted">
        All flows
      </ButtonLink>
      <header className="mt-3">
        <p className="inline-flex items-center gap-2 rounded-full border border-line bg-surface-2 px-3 py-1 text-[12.5px] font-medium text-ink" title={layer.about}>
          <Icon name={layer.icon} className="h-3.5 w-3.5" />
          {layer.label}
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-ink sm:text-[34px]">{role.caption}</h1>
        <p className="mt-1.5 font-mono text-[13.5px] text-muted">{role.path}</p>
        {summary ? <p className="mt-4 max-w-3xl text-[16px] leading-relaxed text-ink/90"><Glossed text={summary} limit={4} /></p> : null}
        {role.comment ? (
          <figure className="mt-4 max-w-3xl border-l-2 border-line pl-4">
            <blockquote className="text-[15px] italic leading-relaxed text-ink/85">“<Glossed text={role.comment} />”</blockquote>
            <figcaption className="mt-1 text-[12.5px] text-muted">From the code’s own comment</figcaption>
          </figure>
        ) : null}
        <div className="mt-4">
          <AiWording ask={{ kind: 'file-summary', path: role.path }} />
        </div>
      </header>

      <Card className="mt-6 grid gap-6 sm:grid-cols-2">
        <Names title="Receives" names={role.receives} />
        <Names title="Passes on" names={role.passes} />
      </Card>

      <section className="mt-8" aria-labelledby="flows-heading">
        <h2 id="flows-heading" className="text-[18px] font-semibold text-ink">{`Used in ${flows.length} flow${flows.length === 1 ? '' : 's'}`}</h2>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {flows.map((feature) => {
            const lines = [...new Set(feature.steps.filter((step) => step.code.path === path).map((step) => step.code.highlightLine))].sort((a, b) => a - b);
            return (
              <li key={feature.id}>
                <Link href={`${base}/flow/${bundle.slugs[feature.id]}`} className={cn('flex items-center gap-3 rounded-xl border border-line glass p-4 shadow-card hover:border-accent/60', focus)}>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-ink">{feature.title}</span>
                    <span className="block font-mono text-[12px] text-muted">{`line${lines.length === 1 ? '' : 's'} ${lines.slice(0, 6).join(', ')}${lines.length > 6 ? ', …' : ''}`}</span>
                  </span>
                  <Icon name="next" className="h-4 w-4 text-muted" />
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="mt-8" aria-labelledby="gates-heading">
        <h2 id="gates-heading" className="text-[18px] font-semibold text-ink">
          Checks in this file
        </h2>
        {gates.length ? (
          <ul className="mt-3 space-y-2">
            {gates.map((gate, index) => {
              const trip = tripGate(gate, index);
              return (
                <li key={trip.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-warning/40 bg-warning-soft/60 p-3">
                  <Icon name="lock" className="h-4 w-4 text-warning" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-ink">{trip.label}</span>
                    {gate.condition ? <code className="block truncate font-mono text-[12px] text-muted">{`line ${gate.code.highlightLine}: if (${gate.condition})`}</code> : null}
                  </span>
                  <span className="rounded-full border border-warning/40 bg-bg px-3 py-1 text-[12.5px] font-medium text-warning">{trip.exit}</span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-2 text-[14px] text-muted">No sign-in, role or owner checks here.</p>
        )}
      </section>

      <ButtonLink href={`${base}/code#${encodeURIComponent(path)}`} variant="secondary" icon="code" className="mt-8">
        Read the code
      </ButtonLink>
    </div>
  );
}
