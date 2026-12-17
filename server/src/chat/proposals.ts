import { randomUUID } from "node:crypto";
import type { Core } from "@strapi/strapi";

import { PLUGIN_ID } from "../constants";
import type { DiffRow, MediaInfo, Operation } from "./content";
import { AppError, getConfig, getLocales } from "./util";

type Data = Record<string, unknown>;

export type Proposal = {
  id: string;
  userId: string;
  /** The chat it was made in. */
  conversationId?: string;
  /** translate = a version of an existing entry in another language (new or replacing). */
  type: "update" | "create" | "translate";
  /** Language the change is written in (update, translate: the target language; create: the main language). */
  locale?: string;
  /** create: other languages created together with the entry. */
  alsoLocales?: string[];
  uid: string;
  kind: "singleType" | "collectionType";
  /** Empty for "create" until it is applied. */
  documentId: string;
  summary: string;
  diff: DiffRow[];
  /** Front-end path to preview, e.g. "/services/whitening". */
  previewPath: string | null;
  /** Full draft data at proposal time (for conflict detection). Empty for "create". */
  before: Record<string, unknown>;
  /** Update: top-level fields to write (full subtrees). Create / translate: the whole entry. */
  payload: Record<string, unknown>;
  /** create: the same entry in other languages. */
  extra?: Record<string, Data>;
  /** translate: whether a version in that language existed before (then `before` holds it). */
  existedBefore?: boolean;
  status: "pending" | "applied" | "discarded";
  createdAt: string;
};

export type HistoryEntry = {
  id: string;
  proposalId: string;
  type: "update" | "create" | "translate";
  locale?: string;
  alsoLocales?: string[];
  uid: string;
  documentId: string;
  summary: string;
  diff: DiffRow[];
  previewPath: string | null;
  /**
   * Update: values of the touched top-level fields before the write. Create: empty (rollback deletes).
   * Translate: the previous version in that language, or null if it was new (rollback deletes that language).
   */
  snapshot: Record<string, unknown> | null;
  userId: string;
  appliedAt: string;
  rolledBackAt?: string;
};

const HISTORY_LIMIT = 50;
const PROPOSAL_TTL_MS = 24 * 60 * 60 * 1000;

export default ({ strapi }: { strapi: Core.Strapi }) => {
  // Recent proposals. Older ones (or after a restart) are read from the saved conversation.
  const proposals = new Map<string, Proposal>();
  const store = () =>
    strapi.store({ type: "plugin", name: PLUGIN_ID, key: "chat-history" });
  const content = () => strapi.plugin(PLUGIN_ID).service("chat-content");
  const conversations = () =>
    strapi.plugin(PLUGIN_ID).service("chat-conversations");

  const readHistory = async () =>
    ((await store().get()) as HistoryEntry[] | null) ?? [];
  const writeHistory = (h: HistoryEntry[]) =>
    store().set({ value: h.slice(0, HISTORY_LIMIT) });

  const kindOf = (uid: string) =>
    (strapi.contentTypes as unknown as Record<string, { kind: string }>)[uid]
      ?.kind === "singleType"
      ? ("singleType" as const)
      : ("collectionType" as const);

  /** previewPaths: { "api::service.service": "/services/{slug}" } */
  function previewPath(
    uid: string,
    data: Record<string, unknown>,
  ): string | null {
    const pattern = getConfig(strapi).previewPaths?.[uid];
    if (!pattern) return null;
    let missing = false;
    const path = pattern.replace(/\{(\w+)\}/g, (_, key: string) => {
      const v = data[key];
      if (typeof v !== "string" || !v) missing = true;
      return encodeURIComponent(String(v ?? ""));
    });
    return missing ? null : path;
  }

  function prune() {
    const cutoff = Date.now() - PROPOSAL_TTL_MS;
    for (const [id, p] of proposals)
      if (Date.parse(p.createdAt) < cutoff) proposals.delete(id);
  }

  function store_(p: Omit<Proposal, "id" | "status" | "createdAt">): Proposal {
    prune();
    const proposal: Proposal = {
      ...p,
      id: randomUUID(),
      status: "pending",
      createdAt: new Date().toISOString(),
    };
    proposals.set(proposal.id, proposal);
    return proposal;
  }

  async function getOwn(id: string, userId: string): Promise<Proposal> {
    const proposal: Proposal | null =
      proposals.get(id) ?? (await conversations().findProposal(id, userId));
    if (!proposal || proposal.userId !== userId)
      throw new AppError("Proposal not found or expired", 404);
    return proposal;
  }

  return {
    previewPath,

    /**
     * Everything the editor can pick in the admin: each allowed type, its entries with the languages they exist in,
     * and "create new" for collections.
     */
    async listTargets() {
      const config = getConfig(strapi);
      const locales = await getLocales(strapi);
      const out = [];
      for (const uid of config.allowedContentTypes) {
        const model = (
          strapi.contentTypes as unknown as Record<
            string,
            { kind: string; info?: { displayName?: string } }
          >
        )[uid];
        if (!model) continue;
        const localized = content().isLocalizedType(uid) && locales.length > 0;
        const codes: Array<string | undefined> = localized
          ? locales.map((l) => l.code)
          : [undefined];
        const docs = strapi.documents(uid as never);
        type Entry = {
          documentId: string;
          title: string;
          previewPath: string | null;
          published: boolean;
          locales: Record<string, { published: boolean; title: string }>;
        };
        const byId = new Map<string, Entry>();
        for (const locale of codes) {
          const drafts = (
            model.kind === "singleType"
              ? [
                  await docs.findFirst({ status: "draft", locale } as never),
                ].filter(Boolean)
              : await docs.findMany({
                  status: "draft",
                  locale,
                  limit: 200,
                } as never)
          ) as Array<Record<string, unknown>>;
          const publishedIds = new Set(
            (
              (await docs.findMany({
                status: "published",
                locale,
                fields: ["documentId"] as never,
                limit: 200,
              } as never)) as Array<{
                documentId: string;
              }>
            ).map((d) => d.documentId),
          );
          for (const d of drafts) {
            const id = String(d.documentId);
            const title = String(
              d.title ?? d.name ?? model.info?.displayName ?? id,
            );
            const entry =
              byId.get(id) ??
              ({
                documentId: id,
                title,
                previewPath: previewPath(uid, d),
                published: false,
                locales: {},
              } as Entry);
            entry.locales[locale ?? ""] = {
              published: publishedIds.has(id),
              title,
            };
            if (locale === codes[0]) entry.published = publishedIds.has(id);
            byId.set(id, entry);
          }
        }
        out.push({
          uid,
          kind: model.kind === "singleType" ? "singleType" : "collectionType",
          displayName: model.info?.displayName ?? uid,
          localized,
          entries: [...byId.values()].sort((x, y) =>
            x.title.localeCompare(y.title, "uk"),
          ),
        });
      }
      return out;
    },

    async propose(args: {
      userId: string;
      uid: string;
      documentId?: string;
      locale?: string;
      operations: Operation[];
      summary: string;
      /** Files the editor attached in this conversation. */
      media?: MediaInfo[];
    }) {
      const result = await content().computeChange(
        args.uid,
        args.documentId,
        args.operations,
        args.locale,
        args.media,
      );
      if (result.diff.length === 0)
        throw new AppError(
          "Nothing to change: the new values equal the current ones",
        );
      return store_({
        userId: args.userId,
        type: "update",
        locale: result.locale,
        uid: args.uid,
        kind: kindOf(args.uid),
        documentId: result.documentId,
        summary: args.summary,
        diff: result.diff,
        previewPath: previewPath(args.uid, result.after),
        before: result.before,
        payload: result.payload,
      });
    },

    async proposeCreate(args: {
      userId: string;
      uid: string;
      data: unknown;
      locale?: string;
      translations?: unknown;
      summary: string;
      media?: MediaInfo[];
    }) {
      const result = await content().computeCreate(
        args.uid,
        args.data,
        args.locale,
        args.translations,
        args.media,
      );
      const extra = result.translations as Record<string, Data>;
      return Object.assign(
        store_({
          userId: args.userId,
          type: "create",
          locale: result.locale,
          alsoLocales: Object.keys(extra),
          extra,
          uid: args.uid,
          kind: kindOf(args.uid),
          documentId: "",
          summary: args.summary,
          diff: result.diff,
          previewPath: previewPath(args.uid, result.data),
          before: {},
          payload: result.data,
        }),
        { untranslated: result.untranslated as string[] },
      );
    },

    async proposeTranslation(args: {
      userId: string;
      uid: string;
      documentId?: string;
      from?: string;
      to: string;
      data: unknown;
      summary: string;
    }) {
      const result = await content().computeTranslation(
        args.uid,
        args.documentId,
        args.from,
        args.to,
        args.data,
      );
      return Object.assign(
        store_({
          userId: args.userId,
          type: "translate",
          locale: result.to,
          uid: args.uid,
          kind: kindOf(args.uid),
          documentId: result.documentId,
          summary: args.summary,
          diff: result.diff,
          previewPath: previewPath(args.uid, result.after),
          before: result.existing ?? {},
          existedBefore: result.existing !== null,
          payload: result.after,
        }),
        { untranslated: result.untranslated as string[] },
      );
    },

    publicView(p: Proposal) {
      const {
        before: _b,
        payload: _p,
        extra: _e,
        ...rest
      } = p as Proposal & { untranslated?: unknown };
      delete (rest as { untranslated?: unknown }).untranslated;
      return rest;
    },

    /** Editor clicked "Save as draft". The only code path that writes content. */
    async apply(id: string, userId: string) {
      const proposal = await getOwn(id, userId);
      if (proposal.status !== "pending")
        throw new AppError(`Proposal is already ${proposal.status}`, 409);

      let snapshot: Record<string, unknown> | null = {};
      const docs = strapi.documents(proposal.uid as never);
      if (proposal.type === "create") {
        // Re-validate: the slug may have been taken and files may have been deleted since the proposal.
        await content().computeCreate(
          proposal.uid,
          proposal.payload,
          proposal.locale,
          undefined,
          await content().mediaOf(proposal.uid, proposal.payload),
        );
        const created = await docs.create({
          data: proposal.payload as never,
          locale: proposal.locale,
        } as never);
        proposal.documentId = String(
          (created as { documentId: string }).documentId,
        );
        for (const [locale, data] of Object.entries(proposal.extra ?? {})) {
          await docs.update({
            documentId: proposal.documentId,
            locale,
            data: data as never,
            status: "draft",
          } as never);
        }
      } else if (proposal.type === "translate") {
        const current = (
          await content().findDraft(
            proposal.uid,
            proposal.documentId,
            proposal.locale,
          )
        ).entry;
        const expected = proposal.existedBefore ? proposal.before : null;
        if (
          JSON.stringify(current?.data ?? null) !== JSON.stringify(expected)
        ) {
          throw new AppError(
            "This language version was changed after the proposal was made. Ask the chat again.",
            409,
          );
        }
        snapshot = current?.data ?? null;
        await docs.update({
          documentId: proposal.documentId,
          locale: proposal.locale,
          data: proposal.payload as never,
          status: "draft",
        } as never);
      } else {
        const current = await content().loadDraft(
          proposal.uid,
          proposal.documentId,
          proposal.locale,
        );
        const touched = Object.keys(proposal.payload);
        const changedMeanwhile = touched.some(
          (k) =>
            JSON.stringify(current.data[k] ?? null) !==
            JSON.stringify(proposal.before[k] ?? null),
        );
        if (changedMeanwhile) {
          throw new AppError(
            "The entry was edited after this proposal was made. Ask the chat again.",
            409,
          );
        }
        snapshot = Object.fromEntries(
          touched.map((k) => [k, current.data[k] ?? null]),
        );
        await docs.update({
          documentId: proposal.documentId,
          locale: proposal.locale,
          data: proposal.payload as never,
          status: "draft",
        } as never);
      }

      proposal.status = "applied";
      await conversations().syncProposal(proposal);
      const entry: HistoryEntry = {
        id: randomUUID(),
        proposalId: proposal.id,
        type: proposal.type,
        locale: proposal.locale,
        alsoLocales: proposal.alsoLocales,
        uid: proposal.uid,
        documentId: proposal.documentId,
        summary: proposal.summary,
        diff: proposal.diff,
        previewPath: proposal.previewPath,
        snapshot,
        userId,
        appliedAt: new Date().toISOString(),
      };
      await writeHistory([entry, ...(await readHistory())]);
      strapi.log.info(
        `[${PLUGIN_ID}] user ${userId} saved draft (${proposal.type}) ${proposal.uid}/${proposal.documentId}: ${proposal.summary}`,
      );
      const { snapshot: _s, ...view } = entry;
      return view;
    },

    async discard(id: string, userId: string) {
      const proposal = await getOwn(id, userId);
      if (proposal.status === "pending") {
        proposal.status = "discarded";
        await conversations().syncProposal(proposal);
      }
      return proposal;
    },

    async listHistory() {
      return (await readHistory()).map(({ snapshot: _s, ...rest }) => rest);
    },

    /** Update: restore the touched fields (as a draft). Create: delete the entry if it was never published. */
    async rollback(historyId: string, userId: string) {
      const history = await readHistory();
      const entry = history.find((h) => h.id === historyId);
      if (!entry) throw new AppError("History entry not found", 404);
      if (entry.rolledBackAt) throw new AppError("Already rolled back", 409);

      const docs = strapi.documents(entry.uid as never);
      const localized = content().isLocalizedType(entry.uid);
      if (entry.type === "create") {
        const published = await docs.findOne({
          documentId: entry.documentId,
          status: "published",
          locale: localized ? "*" : undefined,
        } as never);
        if (published)
          throw new AppError(
            "This page is already published — unpublish or delete it in the Content Manager",
            409,
          );
        await docs.delete({
          documentId: entry.documentId,
          locale: localized ? "*" : undefined,
        } as never);
      } else if (entry.type === "translate" && entry.snapshot === null) {
        // The language version was created by the chat: remove just that language.
        const published = await docs.findOne({
          documentId: entry.documentId,
          status: "published",
          locale: entry.locale,
        } as never);
        if (published)
          throw new AppError(
            "This translation is already published — unpublish it in the Content Manager first",
            409,
          );
        await docs.delete({
          documentId: entry.documentId,
          locale: entry.locale,
        } as never);
      } else {
        await docs.update({
          documentId: entry.documentId,
          locale: entry.locale,
          data: entry.snapshot as never,
          status: "draft",
        } as never);
      }
      entry.rolledBackAt = new Date().toISOString();
      await writeHistory(history);
      strapi.log.info(`[${PLUGIN_ID}] user ${userId} rolled back ${entry.id}`);
      const { snapshot: _s, ...view } = entry;
      return view;
    },
  };
};
