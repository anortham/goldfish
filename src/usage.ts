import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getGoldfishHomeDir } from './workspace.js';

export function usageLabels(client?: string): string {
  const name = (process.env.GOLDFISH_HARNESS?.trim() || client || '').toLowerCase();
  const harness = /^(antigravity|claude|codex|cursor|grok|gemini|opencode|copilot|t3)(?:[-_ ]|$)/.exec(name)?.[1];
  const model = process.env.GOLDFISH_MODEL?.trim();
  const safeModel = model && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(model) ? model : 'unknown';
  return `harness=${harness ?? 'unknown'} model=${safeModel}`;
}

async function report() {
  const groups = new Map<string, { listed: number; used: number; recall: number; checkpoint: number; next: number; brief: number; errors: number }>();
  const now = Date.now();
  for (let days = 6; days >= 0; days--) {
    const date = new Date(now - days * 86_400_000).toISOString().slice(0, 10);
    const path = join(getGoldfishHomeDir(), 'logs', `goldfish-${date}.log`);
    let data: string;
    try {
      data = await readFile(path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    for (const line of data.split('\n')) {
      const match = /^\S+ \[(INFO|ERROR)\] (tools\.list|tool\.call name=(recall|checkpoint|brief|unknown) duration=[\d.]+ms) harness=([a-z]+) model=([\w.-]+)(?: first=([01]) next=([01]))?$/.exec(line);
      if (!match) continue;
      const [, level, event, tool, harness, model, first, next] = match;
      const key = `${harness}\t${model}`;
      const row = groups.get(key) ?? { listed: 0, used: 0, recall: 0, checkpoint: 0, next: 0, brief: 0, errors: 0 };
      groups.set(key, row);
      if (event === 'tools.list') row.listed++;
      if (first === '1') row.used++;
      if (level === 'ERROR') row.errors++;
      else if (tool === 'checkpoint' || tool === 'recall' || tool === 'brief') {
        row[tool]++;
        if (next === '1') row.next++;
      }
    }
  }
  console.log('agent\tmodel\tlisted\tused\trecall\tcheckpoint\tnext\tbrief\terrors');
  for (const [key, row] of groups) console.log([key, ...Object.values(row)].join('\t'));
}

if (import.meta.main) await report();
