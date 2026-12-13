import * as vscode from 'vscode';
import { flowSteps, HEALTH_LABEL, partHue, STAGE_ICON, STAGE_LANE, type FlowItem, type FlowStep, type Health, type PartItem } from './model.js';

/** The CodeDNA sidebar: parts of the app, their flows, and each flow's steps in the code. */

export type Node = { kind: 'part'; part: PartItem } | { kind: 'flow'; flow: FlowItem } | { kind: 'step'; point: FlowStep; flow: FlowItem };

// Colours the extension contributes (package.json), in the app's palette, with light-theme versions.
const HEALTH_ICON: Record<Health, vscode.ThemeIcon> = {
  works: new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('codedna.health.works')),
  broken: new vscode.ThemeIcon('error', new vscode.ThemeColor('codedna.health.broken')),
  flaky: new vscode.ThemeIcon('history', new vscode.ThemeColor('codedna.health.look')),
  ai: new vscode.ThemeIcon('sparkle', new vscode.ThemeColor('codedna.health.look')),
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
    if (node.kind === 'flow') return flowSteps(node.flow.feature).map((point) => ({ kind: 'step', point, flow: node.flow }));
    return [];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (node.kind === 'part') {
      const item = new vscode.TreeItem(node.part.title, vscode.TreeItemCollapsibleState.Expanded);
      // A part is a line on the map: its station dot in the line's colour.
      item.iconPath = new vscode.ThemeIcon('git-commit', new vscode.ThemeColor(`codedna.line.${node.part.hue ?? partHue(this.parts, node.part.title)}`));
      item.contextValue = 'part';
      item.id = `part:${node.part.title}`;
      return item;
    }
    if (node.kind === 'flow') {
      const { feature, title, health, places } = node.flow;
      const item = new vscode.TreeItem(title, vscode.TreeItemCollapsibleState.Collapsed);
      const page = feature.pageTitle ?? feature.page;
      if (health !== 'untested') {
        item.description = HEALTH_LABEL[health];
        item.iconPath = HEALTH_ICON[health];
      }
      item.contextValue = node.flow.trace ? 'flowReplay' : 'flow';
      item.id = `flow:${node.flow.id}`;
      const tip = new vscode.MarkdownString(undefined, true);
      tip.appendMarkdown(`**${escape(title)}**\n\n`);
      if (node.flow.aiTitle) tip.appendText('AI wording\n\n');
      if (page) tip.appendText(`${page}\n\n`);
      if (places > 1) tip.appendText(`Found in ${places} places.\n\n`);
      tip.appendText(`Open ${feature.entry.path}:${feature.entry.highlightLine}`);
      item.tooltip = tip;
      item.accessibilityInformation = { label: health === 'untested' ? title : `${title}, ${HEALTH_LABEL[health]}` };
      const open = this.open({ path: feature.entry.path, startLine: feature.entry.highlightLine, endLine: feature.entry.highlightEndLine ?? feature.entry.highlightLine }, 'Open where it starts');
      if (open) item.command = open;
      return item;
    }
    const { step, label, related } = node.point;
    const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
    item.iconPath = new vscode.ThemeIcon(STAGE_ICON[step.stage] ?? 'circle-small', new vscode.ThemeColor(`codedna.lane.${STAGE_LANE[step.stage] ?? 'wire'}`));
    item.contextValue = 'step';
    item.id = `step:${node.flow.feature.id}:${step.id}`;
    const tip = new vscode.MarkdownString();
    if (this.root) tip.isTrusted = { enabledCommands: ['codedna.openPlace'] };
    const locations = new Map([step, ...related].map(({ code }) => [`${code.path}:${code.highlightLine}`, code]));
    for (const [caption, code] of locations) {
      const place = { path: code.path, startLine: code.highlightLine, endLine: code.highlightEndLine ?? code.highlightLine };
      const args = this.root && encodeURIComponent(JSON.stringify([this.root.toString(), place]));
      if (args) tip.appendMarkdown(`[${escape(caption)}](command:codedna.openPlace?${args})\n\n`);
      else tip.appendText(`${caption}\n\n`);
    }
    item.tooltip = tip;
    return item;
  }

  private open(place: Place, title: string): vscode.Command | undefined {
    if (!this.root) return undefined;
    return { command: 'codedna.openPlace', title, arguments: [this.root, place] };
  }
}

const escape = (text: string) => text.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, '\\$&');
