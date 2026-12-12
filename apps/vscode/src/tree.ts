import * as vscode from 'vscode';
import type { Step } from '@codedna/shared';
import { HEALTH_LABEL, partHue, STAGE_ICON, STAGE_LANE, type FlowItem, type Health, type PartItem } from './model.js';

/** The CodeDNA sidebar: parts of the app, their flows, and each flow's steps in the code. */

export type Node = { kind: 'part'; part: PartItem } | { kind: 'flow'; flow: FlowItem } | { kind: 'step'; step: Step; flow: FlowItem };

// Colours the extension contributes (package.json), in the app's palette, with light-theme versions.
const HEALTH_ICON: Record<Health, vscode.ThemeIcon> = {
  works: new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('codedna.health.works')),
  broken: new vscode.ThemeIcon('error', new vscode.ThemeColor('codedna.health.broken')),
  look: new vscode.ThemeIcon('warning', new vscode.ThemeColor('codedna.health.look')),
  reachable: new vscode.ThemeIcon('eye', new vscode.ThemeColor('codedna.lane.screen')),
  untested: new vscode.ThemeIcon('circle-large-outline', new vscode.ThemeColor('codedna.health.untested')),
};

/** The command that opens a place in the code, given as a file in the app folder and its lines. */
export interface Place {
  path: string;
  startLine: number;
  endLine: number;
}

export class FlowTree implements vscode.TreeDataProvider<Node> {
  private parts: PartItem[] = [];
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;

  /** `root` is the app folder: the steps' paths are relative to it. */
  constructor(private root: vscode.Uri | undefined) {}

  show(parts: PartItem[], root: vscode.Uri): void {
    this.parts = parts;
    this.root = root;
    this.changed.fire(undefined);
  }

  clear(): void {
    this.parts = [];
    this.changed.fire(undefined);
  }

  get isEmpty(): boolean {
    return !this.parts.length;
  }

  getChildren(node?: Node): Node[] {
    if (!node) return this.parts.map((part) => ({ kind: 'part', part }));
    if (node.kind === 'part') return node.part.flows.map((flow) => ({ kind: 'flow', flow }));
    if (node.kind === 'flow') return node.flow.feature.steps.map((step) => ({ kind: 'step', step, flow: node.flow }));
    return [];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (node.kind === 'part') {
      const item = new vscode.TreeItem(node.part.title, vscode.TreeItemCollapsibleState.Expanded);
      const count = node.part.flows.length;
      item.description = `${count} ${count === 1 ? 'flow' : 'flows'}`;
      // A part is a line on the map: its station dot in the line's colour.
      item.iconPath = new vscode.ThemeIcon('git-commit', new vscode.ThemeColor(`codedna.line.${partHue(this.parts, node.part.title)}`));
      item.contextValue = 'part';
      return item;
    }
    if (node.kind === 'flow') {
      const { feature, health, places } = node.flow;
      const item = new vscode.TreeItem(feature.title, vscode.TreeItemCollapsibleState.Collapsed);
      const page = feature.pageTitle ?? feature.page;
      item.description = [HEALTH_LABEL[health], page].filter(Boolean).join(' · ');
      item.iconPath = HEALTH_ICON[health];
      item.contextValue = 'flow';
      item.id = `flow:${feature.id}`;
      const tip = new vscode.MarkdownString(undefined, true);
      tip.appendMarkdown(`**${escape(feature.title)}**\n\n`);
      tip.appendMarkdown(`$(${HEALTH_ICON[health].id}) ${HEALTH_LABEL[health]}`);
      if (page) tip.appendMarkdown(` · on ${escape(page)}`);
      tip.appendMarkdown(`\n\n${feature.steps.length} ${feature.steps.length === 1 ? 'step' : 'steps'}`);
      if (places > 1) tip.appendMarkdown(` · in ${places} places on the page`);
      tip.appendMarkdown('\n\nClick to open where it starts. Expand to follow it through the code.');
      item.tooltip = tip;
      item.accessibilityInformation = { label: `${feature.title}, ${HEALTH_LABEL[health]}${page ? `, on ${page}` : ''}` };
      const open = this.open({ path: feature.entry.path, startLine: feature.entry.startLine, endLine: feature.entry.endLine }, 'Open where it starts');
      if (open) item.command = open;
      return item;
    }
    const { step } = node;
    const item = new vscode.TreeItem(step.title, vscode.TreeItemCollapsibleState.None);
    item.description = `${step.code.path.split('/').pop()}:${step.code.highlightLine}`;
    item.iconPath = new vscode.ThemeIcon(STAGE_ICON[step.stage] ?? 'circle-small', new vscode.ThemeColor(`codedna.lane.${STAGE_LANE[step.stage] ?? 'wire'}`));
    item.contextValue = 'step';
    item.id = `step:${node.flow.feature.id}:${step.id}`;
    const tip = new vscode.MarkdownString();
    tip.appendMarkdown(`${escape(step.plain)}\n\n`);
    if (step.unknownReason) tip.appendMarkdown(`_${escape(step.unknownReason)}_\n\n`);
    tip.appendMarkdown(`\`${escape(step.code.path)}:${step.code.highlightLine}\``);
    item.tooltip = tip;
    const open = this.open({ path: step.code.path, startLine: step.code.highlightLine, endLine: step.code.highlightEndLine ?? step.code.highlightLine }, 'Open this step');
    if (open) item.command = open;
    return item;
  }

  private open(place: Place, title: string): vscode.Command | undefined {
    if (!this.root) return undefined;
    return { command: 'codedna.openPlace', title, arguments: [this.root, place] };
  }
}

const escape = (text: string) => text.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, '\\$&');
