import type { Feature } from './analysis.js';
import { qaTriggerOf } from './qa-plan.js';

const action = /^(?:add|apply|approve|archive|cancel|change|check|choose|clear|close|confirm|connect|continue|copy|create|delete|download|edit|enter|export|filter|find|go|handle|hide|import|join|learn|log|move|open|pick|place|play|post|print|read|refresh|remove|rename|replay|reset|retry|run|save|search|select|send|share|show|sign|start|stop|submit|switch|test|try|update|upload|use|view)\b/i;
const tidyTitle = (value: string) => value.trim().replace(/[\s·:;.!?…]+$/, '');
const capital = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

export function actionWords(value: string): string {
  return value.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
}

export const startsWithAction = (value: string): boolean => action.test(value);

function handlerTitle(name: string): string | undefined {
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) return undefined;
  const words = actionWords(name.replace(/^(?:handle|on)(?=[A-Z_])/, '').replace(/^\$+/, ''));
  return action.test(words) ? capital(words) : undefined;
}

/** Prefer what the person sees and use the traced handler when it names the task more clearly. */
export function flowTitle(feature: Feature): string {
  const trigger = qaTriggerOf(feature);
  const label = tidyTitle(trigger?.label ?? '');
  const title = tidyTitle(feature.title);
  const name = label || title;
  const page = [feature.page, feature.pageTitle, feature.area, feature.section].join(' ');
  if (/^(?:up next|next|next part)$/i.test(name) && /learn|lesson/i.test(page)) return 'Go to the next lesson';
  if (/^back$/i.test(name)) return 'Go back';
  if (trigger?.verb === 'type') return `Enter text in “${label}”`;
  if (action.test(label)) return capital(label);
  const handler = handlerTitle(feature.codeName ?? '');
  if (handler) return handler;
  if (action.test(title)) return capital(title);
  if (feature.entryKind === 'route-handler') {
    const method = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/.exec(feature.codeName ?? title)?.[1];
    return method ? `Handle a ${method} request` : 'Handle a request';
  }
  if (!name) return 'Run the action';
  if (feature.entryKind === 'link' || feature.effects.some((effect) => effect.kind === 'navigation')) return `Open “${name}”`;
  if (feature.entryKind === 'form-action') return `Submit “${name}”`;
  if (feature.entryKind === 'server-action') return `Run “${name}”`;
  return `Use “${name}”`;
}

export function readFlowTitleWording(text: string): string | undefined {
  const title = tidyTitle(text);
  return title.length <= 72 && !/[\r\n\x60]/.test(title) && action.test(title) ? title : undefined;
}
