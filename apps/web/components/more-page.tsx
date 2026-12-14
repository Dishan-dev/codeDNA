'use client';
import { AiSettings } from './ai-helper';
import { AiWordingSwitch } from './ai-wording';
import { PageHeader } from './ui';

export function MorePage() {
  return (
    <>
      <PageHeader title="AI settings">Choose how CodeDNA explains traced code.</PageHeader>
      <div className="mt-8 space-y-4">
        <AiSettings />
        <AiWordingSwitch />
      </div>
    </>
  );
}
