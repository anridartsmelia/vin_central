import { readFileSync, existsSync } from 'fs';
import * as path from 'path';
import type { Role } from '../../entities/user.entity';
import { scanKnowledge, type Finding } from '../security/scanner';
import { buildSystem, RULES, roleSection } from '../prompts';
import type { ToolSpec } from '../tools/tools';

/**
 * The knowledge packs: what the platform does and how to use it, per role, cumulative:
 *   expert = common + expert     admin = common + expert + admin     superadmin = common + expert + admin + superadmin
 * A role never receives the text of a higher role's pack.
 *
 * Every file is scanned (security/scanner.ts scanKnowledge, strict) when it is loaded. ONE finding in ANY file refuses ALL
 * packs: the assistant then reports "not configured" instead of answering from a pack that may carry a hostname, an address,
 * a port, a path, a key, a password or a description of the infrastructure. The finding is logged by kind and line, masked.
 */

export const PACK_FILES = ['common.md', 'expert.md', 'admin.md', 'superadmin.md'] as const;
export type PackFile = (typeof PACK_FILES)[number];

const ROLE_FILES: Record<Role, readonly PackFile[]> = {
  expert: ['common.md', 'expert.md'],
  admin: ['common.md', 'expert.md', 'admin.md'],
  superadmin: ['common.md', 'expert.md', 'admin.md', 'superadmin.md'],
};

export interface PackRefusal {
  file: string;
  findings: Finding[];
}

export interface KnowledgeStatus {
  ok: boolean;
  refused: PackRefusal[];
  /** Characters per role (for the size note in the status answer). */
  sizes: Partial<Record<Role, number>>;
}

export class KnowledgeBase {
  private readonly refused: PackRefusal[] = [];

  constructor(private readonly files: Partial<Record<PackFile, string | null>>) {
    for (const f of PACK_FILES) {
      const text = files[f];
      if (typeof text !== 'string') {
        this.refused.push({ file: f, findings: [] });
        continue;
      }
      const findings = scanKnowledge(text);
      if (findings.length) this.refused.push({ file: f, findings });
    }
    const rules = scanKnowledge(RULES, { allowInfraWords: true });
    if (rules.length) this.refused.push({ file: 'prompts.ts RULES', findings: rules });
  }

  /** Reads the packs shipped next to this file (copied into dist by the nest-cli asset rule). */
  static load(dir: string = __dirname): KnowledgeBase {
    const files: Partial<Record<PackFile, string | null>> = {};
    for (const f of PACK_FILES) {
      const p = path.join(dir, f);
      files[f] = existsSync(p) ? readFileSync(p, 'utf8') : null;
    }
    return new KnowledgeBase(files);
  }

  status(): KnowledgeStatus {
    const sizes: Partial<Record<Role, number>> = {};
    if (!this.refused.length) for (const r of Object.keys(ROLE_FILES) as Role[]) sizes[r] = this.pack(r)!.length;
    return { ok: this.refused.length === 0, refused: this.refused.map((r) => ({ file: r.file, findings: r.findings })), sizes };
  }

  /** The pack of a role, or null when any pack was refused. */
  pack(role: Role): string | null {
    if (this.refused.length) return null;
    return ROLE_FILES[role].map((f) => (this.files[f] as string).trim()).join('\n\n');
  }

  /**
   * The whole system text for a role, scanned once more as assembled (the role section names tools; nothing per user).
   * null when refused.
   */
  system(role: Role, tools: readonly ToolSpec[]): string | null {
    const pack = this.pack(role);
    if (pack === null) return null;
    const roleText = roleSection(role, tools);
    if (scanKnowledge(roleText, { allowInfraWords: true }).length) return null;
    return buildSystem(role, tools, pack);
  }
}
