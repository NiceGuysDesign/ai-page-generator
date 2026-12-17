import type Anthropic from "@anthropic-ai/sdk";
import type { Core } from "@strapi/strapi";

import { PLUGIN_ID } from "../constants";
import type { Target } from "./agent";
import type { MediaInfo } from "./content";
import type { Proposal } from "./proposals";
import { AppError, getConfig } from "./util";

type MessageParam = Anthropic.Beta.BetaMessageParam;

/** One bubble of the chat as the admin shows it. */
export type ViewMessage = {
  role: "user" | "assistant";
  text: string;
  media?: Array<{ id: number; name: string; mime: string; thumb: string; note: string }>;
  proposalIds?: string[];
};

export type Conversation = {
  id: string;
  userId: string;
  title: string;
  target?: Target;
  /** What is sent to Claude. */
  messages: MessageParam[];
  view: ViewMessage[];
  /** Files the editor attached in this conversation (the only new files the agent may use). */
  media: Map<number, MediaInfo>;
  proposals: Proposal[];
  revision: number;
  updatedAt: number;
  /** Loaded from the database and not continued yet: image previews must be read again. */
  resumed?: boolean;
  /** Claude has not been told yet that the editor came back to this chat. */
  announceResume?: boolean;
  /** A message is being answered right now. */
  busy?: boolean;
};

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const UID = `plugin::${PLUGIN_ID}.chat-conversation`;

/** The text block placed before each image preview; it tells which file to read again when a chat is resumed. */
export const previewLabel = (m: { id: number; name: string }) => `Preview of #${m.id} "${m.name}":`;
const PREVIEW_LABEL_RE = /^Preview of #(\d+) "/;

const NOT_STORED = new Set(["thinking", "redacted_thinking", "fallback"]);

/**
 * History as it is stored:
 * - no thinking blocks: they are only valid with the exact model, prompt and history that produced them;
 * - no image bytes: a reference to the file, read again on resume.
 */
export function toStored(messages: MessageParam[]): unknown[] {
  return messages.map((m) => {
    if (typeof m.content === "string") return m;
    const out: unknown[] = [];
    let fileId: number | null = null;
    for (const block of m.content) {
      if (NOT_STORED.has(block.type)) continue;
      if (block.type === "image") {
        if (fileId !== null) out.push({ type: "image_ref", id: fileId });
        continue;
      }
      fileId = block.type === "text" ? Number(PREVIEW_LABEL_RE.exec(block.text)?.[1] ?? NaN) : NaN;
      if (Number.isNaN(fileId)) fileId = null;
      out.push(block);
    }
    return { role: m.role, content: out.length ? out : "…" };
  });
}

export default ({ strapi }: { strapi: Core.Strapi }) => {
  const cache = new Map<string, Conversation>();
  const db = () => strapi.db.query(UID as never);

  function prune() {
    const cutoff = Date.now() - CACHE_TTL_MS;
    for (const [id, c] of cache) if (!c.busy && c.updatedAt < cutoff) cache.delete(id);
  }

  /** The user's conversation, or null when it doesn't exist (or belongs to someone else). */
  async function get(id: string, userId: string): Promise<Conversation | null> {
    prune();
    const cached = cache.get(id);
    if (cached?.busy) return cached.userId === userId ? cached : null;
    const head = (await db().findOne({ select: ["id", "revision"], where: { chatId: id, userId } } as never)) as {
      revision: number;
    } | null;
    if (!head) {
      cache.delete(id);
      return null;
    }
    if (cached && cached.revision === head.revision) return cached;
    const row = (await db().findOne({ where: { chatId: id, userId } } as never)) as Record<string, unknown> | null;
    if (!row) return null;
    const state = JSON.parse(String(row.state ?? "{}")) as {
      messages?: MessageParam[];
      view?: ViewMessage[];
      media?: MediaInfo[];
      proposals?: Proposal[];
    };
    // Another request may have loaded it meanwhile: keep one object per conversation.
    const again = cache.get(id);
    if (again && (again.busy || again.revision === row.revision)) return again;
    const conversation: Conversation = {
      id,
      userId,
      title: String(row.title ?? ""),
      target: row.target ? (JSON.parse(String(row.target)) as Target) : undefined,
      messages: state.messages ?? [],
      view: state.view ?? [],
      media: new Map((state.media ?? []).map((m) => [m.id, m])),
      proposals: state.proposals ?? [],
      revision: Number(row.revision ?? 0),
      updatedAt: Date.now(),
      resumed: true,
      announceResume: true,
    };
    cache.set(id, conversation);
    return conversation;
  }

  async function save(c: Conversation, { touch = false } = {}) {
    const data: Record<string, unknown> = {
      title: c.title,
      target: c.target ? JSON.stringify(c.target) : null,
      revision: c.revision + 1,
      state: JSON.stringify({
        // A resumed chat that was not continued still holds the stored form.
        messages: c.resumed ? c.messages : toStored(c.messages),
        view: c.view,
        media: [...c.media.values()],
        proposals: c.proposals,
      }),
    };
    if (touch) data.lastMessageAt = new Date();
    c.updatedAt = Date.now();
    if (c.revision === 0) {
      await db().create({ data: { ...data, documentId: c.id, chatId: c.id, userId: c.userId } } as never);
      c.revision = 1;
      cache.set(c.id, c);
      await dropOldest(c.userId);
      return;
    }
    const updated = await db().update({ where: { chatId: c.id, userId: c.userId }, data } as never);
    if (updated) c.revision += 1;
    else cache.delete(c.id); // deleted in another tab: don't bring it back
  }

  /** Keeps the newest `chat.maxConversations` per user. */
  async function dropOldest(userId: string) {
    const rows = (await db().findMany({
      select: ["id", "chatId"],
      where: { userId },
      orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
    } as never)) as Array<{ id: number; chatId: string }>;
    const old = rows.slice(getConfig(strapi).maxConversations);
    if (old.length === 0) return;
    await db().deleteMany({ where: { id: { $in: old.map((r) => r.id) } } } as never);
    for (const r of old) cache.delete(r.chatId);
  }

  return {
    get,
    save,

    async list(userId: string) {
      const rows = (await db().findMany({
        select: ["chatId", "title", "target", "lastMessageAt"],
        where: { userId },
        orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
        limit: getConfig(strapi).maxConversations,
      } as never)) as Array<{ chatId: string; title: string; target: string | null; lastMessageAt: string }>;
      return rows.map((r) => ({
        id: r.chatId,
        title: r.title,
        target: r.target ? (JSON.parse(r.target) as Target) : null,
        lastMessageAt: r.lastMessageAt,
      }));
    },

    /** Everything the admin needs to show a conversation again. */
    async open(id: string, userId: string) {
      const c = await get(id, userId);
      if (!c) throw new AppError("Conversation not found", 404);
      const proposals = strapi.plugin(PLUGIN_ID).service("chat-proposals");
      const byId = new Map(c.proposals.map((p) => [p.id, proposals.publicView(p)]));
      return {
        id: c.id,
        title: c.title,
        target: c.target ?? null,
        messages: c.view.map(({ proposalIds, ...m }) => ({
          ...m,
          proposals: proposalIds?.map((pid) => byId.get(pid)).filter(Boolean),
        })),
      };
    },

    async remove(id: string, userId: string) {
      const c = await get(id, userId);
      if (!c) return;
      if (c.busy) throw new AppError("This conversation is being answered right now", 409);
      await db().delete({ where: { chatId: id, userId } } as never);
      cache.delete(id);
    },

    /** A proposal from a saved conversation (after a restart it is no longer in memory). */
    async findProposal(proposalId: string, userId: string): Promise<Proposal | null> {
      const row = (await db().findOne({
        select: ["chatId"],
        where: { userId, state: { $contains: proposalId } },
      } as never)) as { chatId: string } | null;
      const c = row && (await get(row.chatId, userId));
      return c?.proposals.find((p) => p.id === proposalId) ?? null;
    },

    /** Remember that a proposal was saved or discarded. */
    async syncProposal(proposal: Proposal) {
      if (!proposal.conversationId) return;
      try {
        const c = await get(proposal.conversationId, proposal.userId);
        if (!c) return;
        const own = c.proposals.find((p) => p.id === proposal.id);
        if (own && own !== proposal) Object.assign(own, proposal);
        if (proposal.type === "create" && proposal.status === "applied") {
          // The chat continues on the page it has just created.
          c.target = {
            uid: proposal.uid,
            documentId: proposal.documentId,
            title: String(proposal.payload.title ?? proposal.payload.name ?? "").slice(0, 120) || undefined,
            locale: proposal.locale,
          };
        }
        if (!c.busy) await save(c); // otherwise it is saved when the answer is ready
      } catch (error) {
        strapi.log.warn(`[${PLUGIN_ID}] chat: could not update the saved conversation: ${String(error)}`);
      }
    },
  };
};
