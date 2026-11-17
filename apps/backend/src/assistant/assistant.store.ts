import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';

/**
 * Persistence of the assistant, tables of migration ops/0300_assistant.sql:
 *   ops.assistant_conversation  one row per conversation, owned by one user
 *   ops.assistant_message       the questions and answers (plain text, engine-neutral)
 *   ops.assistant_audit         APPEND-ONLY: every question, every model call (tokens, cost), every tool call with its arguments,
 *                               every answer and refusal. Spend caps are sums over this table.
 */

export type AuditKind = 'question' | 'model_call' | 'tool_call' | 'answer' | 'refused' | 'error';

export interface AuditEntry {
  rid: string | null;
  userId: number;
  userEmail: string;
  userRole: string;
  conversationId: string | null;
  messageId: string | null;
  kind: AuditKind;
  toolName?: string | null;
  toolArgs?: Record<string, unknown> | null;
  toolStatus?: number | null;
  toolMs?: number | null;
  text?: string | null;
  engine?: string | null;
  model?: string | null;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  costUsd?: number;
  detail?: Record<string, unknown>;
}

export interface ConversationRow {
  id: string;
  user_id: number;
  user_role: string;
  title: string;
  lang: string;
  created_at: string;
  updated_at: string;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant';
  content: string;
  tools: unknown[];
  status: string;
  cost_usd: number;
  meta: Record<string, unknown>;
  created_at: string;
}

export interface UsageRow {
  user_id: number;
  user_role: string;
  questions: number;
  tool_calls: number;
  cost_usd: number;
}

export interface AssistantStorePort {
  /** The tables exist (contract 'assistant' >= 1 in ops.contract). False: the assistant reports not configured. */
  ready(): Promise<boolean>;
  createConversation(c: { userId: number; userRole: string; title: string; lang: string }): Promise<ConversationRow>;
  /** Only the owner's: another user's id is null, as an unknown id is. */
  getConversation(id: string, userId: number): Promise<ConversationRow | null>;
  listConversations(userId: number, limit: number): Promise<ConversationRow[]>;
  listMessages(conversationId: string, limit: number): Promise<MessageRow[]>;
  addMessage(m: { conversationId: string; userId: number; role: 'user' | 'assistant'; content: string; tools?: unknown[]; status?: string; costUsd?: number; meta?: Record<string, unknown> }): Promise<string>;
  touchConversation(id: string): Promise<void>;
  /** The owner deletes a conversation and its messages (the audit rows stay; they carry no foreign key). */
  deleteConversation(id: string, userId: number): Promise<boolean>;
  /** The owner renames a conversation; null for an unknown id and for somebody else's. updated_at is kept, so a
   *  rename does not move the conversation in the list. */
  renameConversation(id: string, userId: number, title: string): Promise<ConversationRow | null>;
  audit(e: AuditEntry): Promise<void>;
  /** USD booked since the start of today in `tz`; one user, or everybody when userId is null. */
  spentToday(userId: number | null, tz: string): Promise<number>;
  usageToday(tz: string): Promise<UsageRow[]>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The rows of a DataSource.query() answer. TypeORM's Postgres driver answers an UPDATE or DELETE ... RETURNING with
 * [rows, affectedCount] and every other statement with the rows, so `rows.length > 0` on a DELETE was always true (a superadmin's
 * delete of an unknown id answered 204 instead of 404; nothing else was deleted, the WHERE has user_id).
 */
export function returnedRows<T>(result: unknown): T[] {
  if (Array.isArray(result) && result.length === 2 && Array.isArray(result[0]) && typeof result[1] === 'number') return result[0] as T[];
  return Array.isArray(result) ? (result as T[]) : [];
}

@Injectable()
export class AssistantStore implements AssistantStorePort {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async ready(): Promise<boolean> {
    try {
      const rows = await this.ds.query(`SELECT version FROM ops.contract WHERE name = 'assistant'`);
      return Number(rows[0]?.version ?? 0) >= 1;
    } catch {
      return false;
    }
  }

  async createConversation(c: { userId: number; userRole: string; title: string; lang: string }): Promise<ConversationRow> {
    const rows = await this.ds.query(
      `INSERT INTO ops.assistant_conversation (user_id, user_role, title, lang) VALUES ($1, $2, $3, $4)
       RETURNING id, user_id, user_role, title, lang, created_at, updated_at`,
      [c.userId, c.userRole, c.title.slice(0, 200), c.lang],
    );
    return rows[0];
  }

  async getConversation(id: string, userId: number): Promise<ConversationRow | null> {
    if (!UUID.test(id)) return null;
    const rows = await this.ds.query(
      `SELECT id, user_id, user_role, title, lang, created_at, updated_at FROM ops.assistant_conversation WHERE id = $1 AND user_id = $2`,
      [id, userId],
    );
    return rows[0] ?? null;
  }

  async listConversations(userId: number, limit: number): Promise<ConversationRow[]> {
    return this.ds.query(
      `SELECT id, user_id, user_role, title, lang, created_at, updated_at FROM ops.assistant_conversation
        WHERE user_id = $1 ORDER BY updated_at DESC LIMIT $2`,
      [userId, limit],
    );
  }

  async listMessages(conversationId: string, limit: number): Promise<MessageRow[]> {
    const rows = await this.ds.query(
      `SELECT * FROM (SELECT id::text AS id, conversation_id, role, content, tools, status, cost_usd::float8 AS cost_usd, meta, created_at
                        FROM ops.assistant_message WHERE conversation_id = $1 ORDER BY id DESC LIMIT $2) m ORDER BY id::bigint ASC`,
      [conversationId, limit],
    );
    return rows;
  }

  async addMessage(m: { conversationId: string; userId: number; role: 'user' | 'assistant'; content: string; tools?: unknown[]; status?: string; costUsd?: number; meta?: Record<string, unknown> }): Promise<string> {
    const rows = await this.ds.query(
      `INSERT INTO ops.assistant_message (conversation_id, user_id, role, content, tools, status, cost_usd, meta)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8::jsonb) RETURNING id::text AS id`,
      [m.conversationId, m.userId, m.role, m.content.slice(0, 40000), JSON.stringify(m.tools ?? []), m.status ?? 'ok', m.costUsd ?? 0, JSON.stringify(m.meta ?? {})],
    );
    return rows[0].id;
  }

  async touchConversation(id: string): Promise<void> {
    await this.ds.query(`UPDATE ops.assistant_conversation SET updated_at = now() WHERE id = $1`, [id]);
  }

  async audit(e: AuditEntry): Promise<void> {
    await this.ds.query(
      `INSERT INTO ops.assistant_audit (rid, user_id, user_email, user_role, conversation_id, message_id, kind, tool_name, tool_args, tool_status,
                                        tool_ms, text, engine, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, detail)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20::jsonb)`,
      [
        e.rid, e.userId, e.userEmail, e.userRole, e.conversationId, e.messageId, e.kind, e.toolName ?? null,
        e.toolArgs == null ? null : JSON.stringify(e.toolArgs), e.toolStatus ?? null, e.toolMs ?? null,
        e.text == null ? null : e.text.slice(0, 40000), e.engine ?? null, e.model ?? null, e.inputTokens ?? 0, e.outputTokens ?? 0,
        e.cacheReadTokens ?? 0, e.cacheWriteTokens ?? 0, e.costUsd ?? 0, JSON.stringify(e.detail ?? {}),
      ],
    );
  }

  async deleteConversation(id: string, userId: number): Promise<boolean> {
    if (!UUID.test(id)) return false;
    const out = await this.ds.query(`DELETE FROM ops.assistant_conversation WHERE id = $1 AND user_id = $2 RETURNING id`, [id, userId]);
    return returnedRows(out).length > 0;
  }

  async renameConversation(id: string, userId: number, title: string): Promise<ConversationRow | null> {
    if (!UUID.test(id)) return null;
    const out = await this.ds.query(
      `UPDATE ops.assistant_conversation SET title = $3 WHERE id = $1 AND user_id = $2
       RETURNING id, user_id, user_role, title, lang, created_at, updated_at`,
      [id, userId, title.slice(0, 200)],
    );
    return returnedRows<ConversationRow>(out)[0] ?? null;
  }

  async spentToday(userId: number | null, tz: string): Promise<number> {
    const rows = await this.ds.query(
      `SELECT COALESCE(SUM(cost_usd), 0)::float8 AS usd FROM ops.assistant_audit
        WHERE at >= (date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1) AND ($2::int IS NULL OR user_id = $2)`,
      [tz, userId],
    );
    return Number(rows[0]?.usd ?? 0);
  }

  async usageToday(tz: string): Promise<UsageRow[]> {
    return this.ds.query(
      `SELECT user_id, max(user_role) AS user_role, count(*) FILTER (WHERE kind = 'question')::int AS questions,
              count(*) FILTER (WHERE kind = 'tool_call')::int AS tool_calls, COALESCE(SUM(cost_usd), 0)::float8 AS cost_usd
         FROM ops.assistant_audit WHERE at >= (date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1)
        GROUP BY user_id ORDER BY cost_usd DESC`,
      [tz],
    );
  }
}

/** In-memory store: the unit tests and the eval runner (no database, nothing kept). */
export class MemoryAssistantStore implements AssistantStorePort {
  readonly conversations = new Map<string, ConversationRow>();
  readonly messages: MessageRow[] = [];
  readonly audits: Array<AuditEntry & { at: Date }> = [];
  private seq = 0;
  /** Spend booked before this store existed, per user id (tests of the caps); key 0 = everybody else. */
  readonly preSpent = new Map<number, number>();
  isReady = true;

  async ready(): Promise<boolean> {
    return this.isReady;
  }

  async createConversation(c: { userId: number; userRole: string; title: string; lang: string }): Promise<ConversationRow> {
    const now = new Date().toISOString();
    const row: ConversationRow = { id: randomUUID(), user_id: c.userId, user_role: c.userRole, title: c.title.slice(0, 200), lang: c.lang, created_at: now, updated_at: now };
    this.conversations.set(row.id, row);
    return { ...row };
  }

  async getConversation(id: string, userId: number): Promise<ConversationRow | null> {
    const r = this.conversations.get(id);
    return r && r.user_id === userId ? { ...r } : null;
  }

  async listConversations(userId: number, limit: number): Promise<ConversationRow[]> {
    return [...this.conversations.values()].filter((c) => c.user_id === userId).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, limit);
  }

  async listMessages(conversationId: string, limit: number): Promise<MessageRow[]> {
    return this.messages.filter((m) => m.conversation_id === conversationId).slice(-limit).map((m) => ({ ...m }));
  }

  async addMessage(m: { conversationId: string; userId: number; role: 'user' | 'assistant'; content: string; tools?: unknown[]; status?: string; costUsd?: number; meta?: Record<string, unknown> }): Promise<string> {
    const id = String(++this.seq);
    this.messages.push({ id, conversation_id: m.conversationId, role: m.role, content: m.content, tools: m.tools ?? [], status: m.status ?? 'ok', cost_usd: m.costUsd ?? 0, meta: m.meta ?? {}, created_at: new Date().toISOString() });
    return id;
  }

  async touchConversation(id: string): Promise<void> {
    const r = this.conversations.get(id);
    if (r) r.updated_at = new Date(Date.now() + this.seq).toISOString();
  }

  async deleteConversation(id: string, userId: number): Promise<boolean> {
    const r = this.conversations.get(id);
    if (!r || r.user_id !== userId) return false;
    this.conversations.delete(id);
    for (let k = this.messages.length - 1; k >= 0; k--) if (this.messages[k].conversation_id === id) this.messages.splice(k, 1);
    return true;
  }

  async renameConversation(id: string, userId: number, title: string): Promise<ConversationRow | null> {
    const r = this.conversations.get(id);
    if (!r || r.user_id !== userId) return null;
    r.title = title.slice(0, 200);
    return { ...r };
  }

  async audit(e: AuditEntry): Promise<void> {
    this.audits.push({ ...JSON.parse(JSON.stringify(e)), at: new Date() });
  }

  async spentToday(userId: number | null): Promise<number> {
    const booked = this.audits.filter((a) => userId === null || a.userId === userId).reduce((s, a) => s + (a.costUsd ?? 0), 0);
    let pre = 0;
    for (const [u, v] of this.preSpent) if (userId === null || u === userId) pre += v;
    return booked + pre;
  }

  async usageToday(): Promise<UsageRow[]> {
    const by = new Map<number, UsageRow>();
    for (const a of this.audits) {
      const r = by.get(a.userId) ?? { user_id: a.userId, user_role: a.userRole, questions: 0, tool_calls: 0, cost_usd: 0 };
      if (a.kind === 'question') r.questions++;
      if (a.kind === 'tool_call') r.tool_calls++;
      r.cost_usd += a.costUsd ?? 0;
      by.set(a.userId, r);
    }
    return [...by.values()];
  }
}
