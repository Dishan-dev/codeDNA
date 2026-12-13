import type { Page } from 'playwright-core';
import type { QaCheck } from '@codedna/shared';

export async function checkAccessibility(page: Page, path: string, viewport?: 'phone'): Promise<QaCheck[]> {
  const id = `accessibility:${path}:${viewport ? `${viewport}:` : ''}`;
  const device = viewport ? ' on an iPhone 13 viewport' : '';
  try {
    const { default: AxeBuilder } = await import('@axe-core/playwright');
    const { violations } = await new AxeBuilder({ page }).analyze();
    const warnings = violations.filter((violation) => violation.impact === 'critical' || violation.impact === 'serious').map((violation): QaCheck => ({
      id: `${id}${violation.id}`,
      title: violation.help,
      page: path,
      status: 'warning',
      source: 'confirmed',
      detail: `Axe found ${violation.nodes.length} ${violation.impact} ${violation.nodes.length === 1 ? 'instance' : 'instances'} on this page${device}.`,
      evidence: [violation.helpUrl, ...violation.nodes.slice(0, 8).map((node) => node.target.map(String).join(' → '))],
    }));
    return warnings.length ? warnings : [{
      id: `${id}scan`, title: `Accessibility on ${path}${device}`, page: path, status: 'passed', source: 'confirmed',
      detail: `Axe found no serious or critical violations${device}.`,
    }];
  } catch (error) {
    return [{
      id: `${id}scan`, title: `Accessibility on ${path}${device}`, page: path, status: 'skipped', source: 'confirmed',
      detail: 'CodeDNA could not scan this page for accessibility.',
      evidence: [(error as Error).message.split('\n')[0]!],
    }];
  }
}
