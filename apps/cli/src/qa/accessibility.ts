import type { Page } from 'playwright-core';
import type { QaCheck } from '@codedna/shared';

export async function checkAccessibility(page: Page, path: string): Promise<QaCheck[]> {
  try {
    const { default: AxeBuilder } = await import('@axe-core/playwright');
    const { violations } = await new AxeBuilder({ page }).analyze();
    const warnings = violations.filter((violation) => violation.impact === 'critical' || violation.impact === 'serious').map((violation): QaCheck => ({
      id: `accessibility:${path}:${violation.id}`,
      title: violation.help,
      page: path,
      status: 'warning',
      source: 'confirmed',
      detail: `Axe found ${violation.nodes.length} ${violation.impact} ${violation.nodes.length === 1 ? 'instance' : 'instances'} on this page.`,
      evidence: [violation.helpUrl, ...violation.nodes.slice(0, 8).map((node) => node.target.map(String).join(' → '))],
    }));
    return warnings.length ? warnings : [{
      id: `accessibility:${path}:scan`, title: `Accessibility on ${path}`, page: path, status: 'passed', source: 'confirmed',
      detail: 'Axe found no serious or critical violations.',
    }];
  } catch (error) {
    return [{
      id: `accessibility:${path}:scan`, title: `Accessibility on ${path}`, page: path, status: 'skipped', source: 'confirmed',
      detail: 'CodeDNA could not scan this page for accessibility.',
      evidence: [(error as Error).message.split('\n')[0]!],
    }];
  }
}
