import * as React from "react";
import {
  Alert,
  Badge,
  Box,
  Button,
  Flex,
  Loader,
  TextInput,
  Textarea,
  Typography,
} from "@strapi/design-system";
import {
  Layouts,
  Page,
  useFetchClient,
  useStrapiApp,
} from "@strapi/strapi/admin";

import { ConversationList, type ConversationSummary } from "../components/ConversationList";
import { DevicePreview } from "../components/DevicePreview";
import { PLUGIN_ID } from "../pluginId";

type DiffRow = {
  op: "set" | "add" | "remove" | "move" | "create" | "translate";
  path: string;
  before: unknown;
  after: unknown;
};
type Proposal = {
  type: "update" | "create" | "translate";
  locale?: string;
  alsoLocales?: string[];
  previewPath: string | null;
  id: string;
  uid: string;
  kind: "singleType" | "collectionType";
  documentId: string;
  summary: string;
  diff: DiffRow[];
  status: "pending" | "applied" | "discarded";
};
type Message = {
  role: "user" | "assistant" | "error";
  /** Files the editor attached to this message. */
  media?: Attachment[];
  text: string;
  proposals?: Proposal[];
};
type HistoryEntry = {
  type: "update" | "create" | "translate";
  locale?: string;
  alsoLocales?: string[];
  previewPath: string | null;
  id: string;
  uid: string;
  documentId: string;
  summary: string;
  diff: DiffRow[];
  appliedAt: string;
  rolledBackAt?: string;
};
type TargetEntry = {
  documentId: string;
  title: string;
  previewPath: string | null;
  published: boolean;
  /** Languages this entry exists in (draft), with their publish state. */
  locales: Record<string, { published: boolean; title: string }>;
};
type LocaleInfo = { code: string; name: string; isDefault: boolean };
type TargetGroup = {
  uid: string;
  kind: "singleType" | "collectionType";
  displayName: string;
  localized: boolean;
  entries: TargetEntry[];
};
/** "uid|documentId" for an existing entry, "uid|new" to create one. */
type TargetKey = string;

type Config = {
  enabled: boolean;
  model: string;
  allowedContentTypes: string[];
  previewUrl: string | null;
  previewSecret: string | null;
  previewDefaultLocale: string | null;
  locales: LocaleInfo[];
  hasApiKey: boolean;
  apiKeyEnvVar: string;
};

const BASE = `/${PLUGIN_ID}/chat`;

function errorMessage(error: unknown): string {
  const e = error as {
    response?: { data?: { error?: { message?: string } } };
    message?: string;
  };
  return e?.response?.data?.error?.message || e?.message || "Request failed";
}

const show = (v: unknown) =>
  v === null || v === undefined || v === "" ? "—" : String(v);

/** A Media Library file attached to the next message, with the editor's note on where it goes. */
type Attachment = {
  id: number;
  name: string;
  mime: string;
  thumb: string;
  note: string;
};
type MediaView = {
  __media: Array<{ id: number; name: string; thumb: string; mime: string }>;
};
const isMediaView = (v: unknown): v is MediaView =>
  typeof v === "object" && v !== null && Array.isArray((v as MediaView).__media);

/** Uploads have relative urls (/uploads/…) on the local provider; the admin may run on another origin. */
const fileUrl = (url: string) =>
  !url || /^(https?:|data:|blob:)/.test(url)
    ? url
    : `${((window as unknown as { strapi?: { backendURL?: string } }).strapi?.backendURL ?? "").replace(/\/$/, "")}${url}`;

const Thumb = ({
  file,
  size = 48,
}: {
  file: { name: string; thumb: string; mime: string };
  size?: number;
}) =>
  file.mime.startsWith("image/") && file.thumb ? (
    <img
      src={fileUrl(file.thumb)}
      alt={file.name}
      title={file.name}
      style={{
        width: size,
        height: size,
        objectFit: "cover",
        borderRadius: 4,
        display: "block",
        background: "#f6f6f9",
      }}
    />
  ) : (
    <Flex
      justifyContent="center"
      alignItems="center"
      title={file.name}
      style={{
        width: size,
        height: size,
        borderRadius: 4,
        background: "#f0f0ff",
        fontSize: 20,
      }}
    >
      {file.mime.startsWith("video/") ? "🎬" : file.mime.startsWith("audio/") ? "🎵" : "📄"}
    </Flex>
  );

/** A diff value: text, or thumbnails + names for media fields. */
const DiffValue = ({ value, color, strike }: { value: unknown; color: string; strike?: boolean }) =>
  isMediaView(value) ? (
    <Flex gap={2} wrap="wrap" style={{ opacity: strike ? 0.55 : 1 }}>
      {value.__media.map((m) => (
        <Flex key={m.id} gap={2} alignItems="center">
          <Thumb file={m} size={40} />
          <Typography
            textColor={color}
            variant="pi"
            style={{ textDecoration: strike ? "line-through" : undefined }}
          >
            {m.name}
          </Typography>
        </Flex>
      ))}
    </Flex>
  ) : (
    <Typography
      textColor={color}
      style={{ textDecoration: strike ? "line-through" : undefined }}
    >
      {show(value)}
    </Typography>
  );

function contentManagerUrl({
  uid,
  kind,
  documentId,
  locale,
}: Pick<Proposal, "uid" | "kind" | "documentId" | "locale">) {
  const base =
    kind === "singleType"
      ? `/admin/content-manager/single-types/${uid}`
      : `/admin/content-manager/collection-types/${uid}/${documentId}`;
  return locale ? `${base}?plugins[i18n][locale]=${locale}` : base;
}

const LANG = (code?: string) => (code ? code.toUpperCase() : "");

const OP_LABEL: Record<DiffRow["op"], string> = {
  set: "зміна",
  add: "+ додано",
  remove: "− видалено",
  move: "↕ переміщено",
  create: "★ нова сторінка",
  translate: "🌐 переклад",
};

const DiffTable = ({ diff }: { diff: DiffRow[] }) => (
  <Box marginTop={2}>
    {diff.map((row, i) => (
      <Box
        key={`${row.path}-${i}`}
        paddingTop={2}
        paddingBottom={2}
        style={{ borderTop: "1px solid #eaeaef" }}
      >
        <Flex gap={2}>
          <Badge>{OP_LABEL[row.op] ?? row.op}</Badge>
          <Typography variant="sigma" textColor="neutral600">
            {row.path}
          </Typography>
        </Flex>
        {row.before !== null &&
          row.before !== undefined &&
          row.op !== "add" &&
          row.op !== "create" && (
            <Box marginTop={1} padding={2} background="danger100" hasRadius>
              <DiffValue
                value={row.before}
                color="danger700"
                strike={row.op !== "move"}
              />
            </Box>
          )}
        {row.after !== null && row.after !== undefined && (
          <Box marginTop={1} padding={2} background="success100" hasRadius>
            <DiffValue value={row.after} color="success700" />
          </Box>
        )}
      </Box>
    ))}
  </Box>
);

export const ChatPage = () => {
  const { get, post, del } = useFetchClient();
  const [config, setConfig] = React.useState<Config | null>(null);
  const [messages, setMessages] = React.useState<Message[]>([]);
  const [input, setInput] = React.useState("");
  const [attachments, setAttachments] = React.useState<Attachment[]>([]);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  // The Media Library picker registered by the upload plugin (the one rich-text editors use).
  const components = useStrapiApp(
    "AiChat",
    (state: { components: Record<string, unknown> }) => state.components,
  );
  const MediaLibraryDialog = components["media-library"] as
    | React.ComponentType<{
        allowedTypes?: string[];
        multiple?: boolean;
        onClose: () => void;
        onSelectAssets: (assets: Array<Record<string, unknown>>) => void;
      }>
    | undefined;
  const addAssets = (assets: Array<Record<string, unknown>>) => {
    setAttachments((prev) => {
      const next = [...prev];
      for (const a of assets) {
        const id = Number(a.id);
        if (!Number.isInteger(id) || next.some((x) => x.id === id)) continue;
        const formats = (a.formats ?? {}) as Record<string, { url?: string }>;
        const url = String(a.url ?? "");
        next.push({
          id,
          name: String(a.name ?? `#${id}`),
          mime: String(a.mime ?? ""),
          thumb: formats.thumbnail?.url ?? url,
          note: "",
        });
      }
      return next.slice(0, 12);
    });
    setPickerOpen(false);
  };
  const [busy, setBusy] = React.useState(false);
  const [conversationId, setConversationId] = React.useState<string | null>(
    null,
  );
  const [chatsOpen, setChatsOpen] = React.useState(false);
  const [chats, setChats] = React.useState<ConversationSummary[] | null>(null);
  const [chatsError, setChatsError] = React.useState<string | null>(null);
  const [history, setHistory] = React.useState<HistoryEntry[]>([]);
  const [previewKey, setPreviewKey] = React.useState(0);
  const [previewPath, setPreviewPath] = React.useState<string | null>(null);
  const [chatOpen, setChatOpen] = React.useState(true);
  const [targets, setTargets] = React.useState<TargetGroup[]>([]);
  const [targetKey, setTargetKey] = React.useState<TargetKey>("");
  /** Language the editor works in: preview, edits and new pages use it. '' until the config is loaded. */
  const [locale, setLocale] = React.useState("");

  const [targetsError, setTargetsError] = React.useState<string | null>(null);
  const loadTargets = React.useCallback(async () => {
    try {
      const { data } = await get<{ data: TargetGroup[] }>(`${BASE}/targets`);
      setTargets(data.data);
      setTargetsError(null);
      return data.data;
    } catch (e) {
      const status = (e as { status?: number; response?: { status?: number } })
        ?.status;
      setTargetsError(
        status === 404
          ? "Сервер не знає маршруту /ai-page-generator/chat/targets — перезапустіть Strapi після оновлення плагіна."
          : `Не вдалося завантажити список сторінок: ${errorMessage(e)}`,
      );
      return [];
    }
  }, [get]);

  const resolveTarget = (key: TargetKey) => {
    const [uid, id] = key.split("|");
    const group = targets.find((g) => g.uid === uid);
    if (!group) return null;
    if (id === "new") return { group, entry: null, create: true };
    return {
      group,
      entry: group.entries.find((e) => e.documentId === id) ?? null,
      create: false,
    };
  };

  const selectTarget = (key: TargetKey, list: TargetGroup[] = targets) => {
    setTargetKey(key);
    if (!key) return setPreviewPath(null);
    const [uid, id] = key.split("|");
    const entry = list
      .find((g) => g.uid === uid)
      ?.entries.find((e) => e.documentId === id);
    setPreviewPath(id === "new" ? null : (entry?.previewPath ?? null));
  };
  const [actionBusy, setActionBusy] = React.useState<string | null>(null);

  const loadHistory = React.useCallback(async () => {
    try {
      const { data } = await get<{ data: HistoryEntry[] }>(`${BASE}/history`);
      setHistory(data.data);
    } catch {
      // ignore
    }
  }, [get]);

  React.useEffect(() => {
    get<{ data: Config }>(`${BASE}/config`)
      .then(({ data }) => {
        setConfig(data.data);
        setLocale((l) => l || data.data.locales?.[0]?.code || "");
        if (!data.data.enabled) return;
        loadHistory();
        loadTargets();
      })
      .catch((e) => setMessages([{ role: "error", text: errorMessage(e) }]));
  }, [get, loadHistory, loadTargets]);

  const updateProposal = (id: string, patch: Partial<Proposal>) =>
    setMessages((prev) =>
      prev.map((m) => ({
        ...m,
        proposals: m.proposals?.map((p) =>
          p.id === id ? { ...p, ...patch } : p,
        ),
      })),
    );

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    const media = attachments;
    setInput("");
    setAttachments([]);
    setMessages((prev) => [
      ...prev,
      { role: "user", text, media: media.length ? media : undefined },
    ]);
    setBusy(true);
    try {
      const sel = resolveTarget(targetKey);
      const target = sel
        ? {
            uid: sel.group.uid,
            documentId: sel.entry?.documentId,
            create: sel.create,
            title: sel.entry?.title,
            locale: sel.group.localized ? locale : undefined,
          }
        : undefined;
      const { data } = await post<{
        data: { conversationId: string; reply: string; proposals: Proposal[] };
      }>(`${BASE}/message`, {
        message: text,
        conversationId,
        target,
        media: media.length
          ? media.map(({ id, note }) => ({ id, note: note.trim() || undefined }))
          : undefined,
      });
      const res = data.data as {
        conversationId: string;
        reply: string;
        proposals: Proposal[];
      };
      setConversationId(res.conversationId);
      setMessages((prev) => [
        ...prev,
        { role: "assistant", text: res.reply, proposals: res.proposals },
      ]);
      const withPath = [...res.proposals]
        .reverse()
        .find((p) => p.type === "update" && p.previewPath);
      if (withPath?.previewPath) setPreviewPath(withPath.previewPath);
    } catch (e) {
      // The server forgets a message it could not answer: give it back to send again.
      setInput((cur) => cur || text);
      setAttachments((cur) => (cur.length ? cur : media));
      setMessages((prev) => [
        ...prev,
        { role: "error", text: errorMessage(e) },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const apply = async (p: Proposal) => {
    setActionBusy(p.id);
    try {
      const { data } = await post<{ data: { documentId: string } }>(
        `${BASE}/proposals/${p.id}/apply`,
        {},
      );
      updateProposal(p.id, {
        status: "applied",
        documentId: data.data.documentId,
      });
      if (p.type !== "create" && p.previewPath) setPreviewPath(p.previewPath);
      // Show the language that was just written (e.g. the new English version).
      if (p.locale && p.type === "translate") setLocale(p.locale);
      setPreviewKey((k) => k + 1);
      loadHistory();
      const list = await loadTargets();
      if (p.type === "create")
        selectTarget(`${p.uid}|${data.data.documentId}`, list);
    } catch (e) {
      setMessages((prev) => [
        ...prev,
        { role: "error", text: errorMessage(e) },
      ]);
    } finally {
      setActionBusy(null);
    }
  };

  const discard = async (p: Proposal) => {
    setActionBusy(p.id);
    try {
      await post(`${BASE}/proposals/${p.id}/discard`, {});
      updateProposal(p.id, { status: "discarded" });
    } catch (e) {
      setMessages((prev) => [
        ...prev,
        { role: "error", text: errorMessage(e) },
      ]);
    } finally {
      setActionBusy(null);
    }
  };

  const rollback = async (h: HistoryEntry) => {
    setActionBusy(h.id);
    try {
      await post(`${BASE}/history/${h.id}/rollback`, {});
      if (h.previewPath) setPreviewPath(h.previewPath);
      setPreviewKey((k) => k + 1);
      loadHistory();
      const list = await loadTargets();
      if (h.type === "create" && targetKey === `${h.uid}|${h.documentId}`)
        selectTarget("", list);
    } catch (e) {
      setMessages((prev) => [
        ...prev,
        { role: "error", text: errorMessage(e) },
      ]);
    } finally {
      setActionBusy(null);
    }
  };

  /** Earlier chats stay saved: they are in the "Чати" list. */
  const newConversation = () => {
    setConversationId(null);
    setMessages([]);
    setChatsOpen(false);
  };

  const showChats = async () => {
    setChatsOpen(true);
    setChats(null);
    setChatsError(null);
    try {
      const { data } = await get<{ data: ConversationSummary[] }>(
        `${BASE}/conversations`,
      );
      setChats(data.data);
    } catch (e) {
      setChats([]);
      setChatsError(errorMessage(e));
    }
  };

  const openConversation = async (id: string) => {
    setActionBusy(id);
    setChatsError(null);
    try {
      const { data } = await get<{
        data: {
          id: string;
          target: ConversationSummary["target"];
          messages: Message[];
        };
      }>(`${BASE}/conversations/${id}`);
      const { target, messages: saved } = data.data;
      const list = await loadTargets();
      setConversationId(id);
      setMessages(saved);
      if (target?.locale) setLocale(target.locale);
      const group = list.find((g) => g.uid === target?.uid);
      const exists = group?.entries.some(
        (e) => e.documentId === target?.documentId,
      );
      // The page may have been deleted since: then the editor picks another one.
      selectTarget(
        !group || !target
          ? ""
          : exists
            ? `${group.uid}|${target.documentId}`
            : !target.documentId && group.kind === "collectionType"
              ? `${group.uid}|new`
              : "",
        list,
      );
      setPreviewKey((k) => k + 1);
      setChatsOpen(false);
    } catch (e) {
      setChatsError(errorMessage(e));
    } finally {
      setActionBusy(null);
    }
  };

  const deleteConversation = async (c: ConversationSummary) => {
    if (!window.confirm(`Видалити чат «${c.title}»? Зміни на сайті залишаться.`))
      return;
    setActionBusy(c.id);
    setChatsError(null);
    try {
      await del(`${BASE}/conversations/${c.id}`);
      setChats((prev) => prev?.filter((x) => x.id !== c.id) ?? null);
      if (c.id === conversationId) {
        setConversationId(null);
        setMessages([]);
      }
    } catch (e) {
      setChatsError(errorMessage(e));
    } finally {
      setActionBusy(null);
    }
  };

  const targetLabel = (target: ConversationSummary["target"]) => {
    if (!target) return "";
    const group = targets.find((g) => g.uid === target.uid);
    const name =
      group?.kind === "singleType"
        ? group.displayName
        : (group?.entries.find((e) => e.documentId === target.documentId)
            ?.title ??
          target.title ??
          group?.displayName ??
          "");
    return target.locale && (config?.locales.length ?? 0) > 1
      ? `${name} · ${LANG(target.locale)}`
      : name;
  };

  const selected = targetKey ? resolveTarget(targetKey) : null;
  const locales = config?.locales ?? [];
  const defaultLocale =
    config?.previewDefaultLocale ??
    locales.find((l) => l.isDefault)?.code ??
    locales[0]?.code;
  const localized = Boolean(selected?.group.localized && locales.length > 1);
  /** The selected entry has no version in the chosen language yet. */
  const missingTranslation = Boolean(
    localized && selected?.entry && !selected.entry.locales?.[locale],
  );

  const previewSrc = (status: "draft" | "published") => {
    if (!config?.previewUrl) return null;
    if (previewPath === null || missingTranslation) return null;
    const path = previewPath === "/" ? "" : previewPath;
    // Default language has no URL prefix on the site; others do: /en/preview/draft/services/…
    const prefix =
      localized && locale && locale !== defaultLocale ? `/${locale}` : "";
    return `${config.previewUrl.replace(/\/$/, "")}${prefix}/preview/${status}${path}?secret=${encodeURIComponent(config.previewSecret ?? "")}&v=${previewKey}`;
  };
  const publishedExists = localized
    ? Boolean(selected?.entry?.locales?.[locale]?.published)
    : (selected?.entry?.published ?? true);

  const chatSidebar = (
    <Box
      background="neutral0"
      style={{
        width: 400,
        height: "100vh",
        position: "sticky",
        top: 0,
        display: "flex",
        flexDirection: "column",
        borderRight: "1px solid #eaeaef",
      }}
    >
      <Flex
        justifyContent="space-between"
        paddingLeft={5}
        paddingRight={3}
        paddingTop={6}
        paddingBottom={5}
        style={{ borderBottom: "1px solid #eaeaef" }}
      >
        <Typography variant="beta" tag="h2">
          AI чат
        </Typography>
        <Flex gap={1}>
          <Button
            variant={chatsOpen ? "secondary" : "tertiary"}
            size="S"
            onClick={() => (chatsOpen ? setChatsOpen(false) : showChats())}
            disabled={busy || actionBusy !== null}
            aria-expanded={chatsOpen}
            title="Попередні чати"
          >
            Чати
          </Button>
          <Button
            variant="tertiary"
            size="S"
            onClick={newConversation}
            disabled={busy || actionBusy !== null}
          >
            Нова розмова
          </Button>
          <Button
            variant="ghost"
            size="S"
            onClick={() => setChatOpen(false)}
            aria-label="Сховати чат"
          >
            ✕
          </Button>
        </Flex>
      </Flex>
      {chatsOpen && (
        <>
          {chatsError && (
            <Box padding={4}>
              <Typography variant="pi" textColor="danger600">
                {chatsError}
              </Typography>
            </Box>
          )}
          <ConversationList
            items={chats}
            currentId={conversationId}
            busyId={actionBusy}
            targetLabel={targetLabel}
            onOpen={openConversation}
            onDelete={deleteConversation}
          />
        </>
      )}
      <Flex
        direction="column"
        alignItems="stretch"
        gap={1}
        padding={4}
        style={{
          borderBottom: "1px solid #eaeaef",
          display: chatsOpen ? "none" : undefined,
        }}
      >
        <Typography variant="sigma" textColor="neutral600">
          Що редагуємо
        </Typography>
        <select
          aria-label="Що редагуємо"
          value={targetKey}
          onChange={(e) => selectTarget(e.target.value)}
          style={{
            width: "100%",
            border: "1px solid #dcdce4",
            borderRadius: 4,
            padding: "8px 10px",
            fontSize: 14,
            background: "#fff",
            color: "#32324d",
          }}
        >
          <option value="" disabled>
            — оберіть сторінку —
          </option>
          {targets.map((g) => (
            <optgroup key={g.uid} label={g.displayName}>
              {g.entries.map((e) => (
                <option key={e.documentId} value={`${g.uid}|${e.documentId}`}>
                  {g.kind === "singleType" ? g.displayName : e.title}
                  {e.published ? "" : " (чернетка)"}
                  {g.localized && locales.length > 1
                    ? ` · ${locales.map((l) => (e.locales?.[l.code] ? LANG(l.code) : `${LANG(l.code)}✗`)).join(" ")}`
                    : ""}
                </option>
              ))}
              {g.kind === "collectionType" && (
                <option value={`${g.uid}|new`}>
                  + Створити новий запис: {g.displayName}
                </option>
              )}
            </optgroup>
          ))}
        </select>
        {targetsError && (
          <Typography variant="pi" textColor="danger600">
            {targetsError}
          </Typography>
        )}
        {locales.length > 1 && (
          <Flex gap={2} marginTop={2} alignItems="center">
            <Typography variant="sigma" textColor="neutral600">
              Мова
            </Typography>
            {locales.map((l) => {
              const exists =
                !selected?.entry ||
                !selected.group.localized ||
                Boolean(selected.entry.locales?.[l.code]);
              return (
                <Button
                  key={l.code}
                  size="S"
                  variant={locale === l.code ? "default" : "tertiary"}
                  onClick={() => setLocale(l.code)}
                  title={exists ? l.name : `${l.name}: ще не перекладено`}
                >
                  {LANG(l.code)}
                  {exists ? "" : " ✗"}
                </Button>
              );
            })}
          </Flex>
        )}
        {missingTranslation && (
          <Typography variant="pi" textColor="neutral600">
            Цієї сторінки ще немає мовою {LANG(locale)}. Напишіть у чат,
            наприклад: «Переклади цю сторінку з української».
          </Typography>
        )}
        {!targetsError && targets.length === 0 && (
          <Typography variant="pi" textColor="neutral500">
            Немає доступних сторінок (перевірте allowedContentTypes у
            config/plugins.ts).
          </Typography>
        )}
      </Flex>
      <Flex
        direction="column"
        alignItems="stretch"
        gap={3}
        padding={4}
        style={{
          flex: 1,
          overflowY: "auto",
          display: chatsOpen ? "none" : undefined,
        }}
      >
        {messages.length === 0 && (
          <Typography textColor="neutral600">
            Оберіть сторінку вгорі й напишіть, що змінити. Наприклад: «Додай
            блок FAQ з 4 питаннями перед закликом до дії». Для нової сторінки
            оберіть «+ Створити…» і опишіть послугу.
            {locales.length > 1 &&
              " Мови: оберіть EN і напишіть «Переклади цю сторінку з української», або створюйте одразу двома мовами: «Створи сторінку послуги «Вініри» українською та англійською»."}
          </Typography>
        )}
        {messages.map((m, i) => (
          <Box
            key={i}
            padding={3}
            hasRadius
            background={
              m.role === "user"
                ? "primary100"
                : m.role === "error"
                  ? "danger100"
                  : "neutral100"
            }
            style={{
              alignSelf: m.role === "user" ? "flex-end" : "stretch",
              maxWidth: m.role === "user" ? "85%" : undefined,
            }}
          >
            <Typography
              style={{ whiteSpace: "pre-wrap" }}
              textColor={m.role === "error" ? "danger700" : undefined}
            >
              {m.text}
            </Typography>
            {m.media && (
              <Flex gap={2} wrap="wrap" marginTop={2}>
                {m.media.map((f) => (
                  <Box key={f.id} title={f.note ? `${f.name} → ${f.note}` : f.name}>
                    <Thumb file={f} size={44} />
                    {f.note && (
                      <Typography variant="pi" textColor="neutral600">
                        → {f.note}
                      </Typography>
                    )}
                  </Box>
                ))}
              </Flex>
            )}
            {m.proposals?.map((p) => (
              <Box
                key={p.id}
                marginTop={3}
                padding={3}
                background="neutral0"
                hasRadius
                borderColor="neutral200"
              >
                <Flex justifyContent="space-between" gap={2}>
                  <Typography fontWeight="bold">
                    {p.summary || "Запропонована зміна"}
                    {p.locale && locales.length > 1
                      ? ` · ${[p.locale, ...(p.alsoLocales ?? [])].map(LANG).join(" + ")}`
                      : ""}
                  </Typography>
                  <Badge>
                    {p.status === "pending"
                      ? "очікує"
                      : p.status === "applied"
                        ? "збережено як чернетку"
                        : "відхилено"}
                  </Badge>
                </Flex>
                <DiffTable diff={p.diff} />
                {p.status === "pending" && (
                  <Flex gap={2} marginTop={3}>
                    <Button
                      onClick={() => apply(p)}
                      loading={actionBusy === p.id}
                    >
                      Зберегти як чернетку
                    </Button>
                    <Button
                      variant="tertiary"
                      onClick={() => discard(p)}
                      disabled={actionBusy === p.id}
                    >
                      Відхилити
                    </Button>
                  </Flex>
                )}
                {p.status === "applied" && (
                  <Box marginTop={3}>
                    <Typography variant="pi" textColor="neutral600">
                      {p.type === "create"
                        ? "Сторінку створено як чернетку. "
                        : p.type === "translate"
                          ? `Переклад (${LANG(p.locale)}) збережено як чернетку. `
                          : ""}
                      Перевірте превʼю і опублікуйте в{" "}
                      <a href={contentManagerUrl(p)}>Content Manager</a>.
                    </Typography>
                  </Box>
                )}
              </Box>
            ))}
          </Box>
        ))}
        {busy && (
          <Flex gap={2}>
            <Loader small />
            <Typography textColor="neutral600">Claude думає…</Typography>
          </Flex>
        )}
      </Flex>

      <Box
        padding={4}
        style={{
          borderTop: "1px solid #eaeaef",
          display: chatsOpen ? "none" : undefined,
        }}
      >
        {attachments.length > 0 && (
          <Flex direction="column" alignItems="stretch" gap={2} marginBottom={3}>
            <Typography variant="pi" textColor="neutral600">
              Медіа для цього повідомлення. Вкажіть, куди кожне: «hero», «обкладинка», «блок 3».
            </Typography>
            {attachments.map((f) => (
              <Flex key={f.id} gap={2} alignItems="center">
                <Thumb file={f} size={40} />
                <Box style={{ flex: 1, minWidth: 0 }}>
                  <Typography
                    variant="pi"
                    ellipsis
                    style={{ display: "block", marginBottom: 2 }}
                  >
                    {f.name}
                  </Typography>
                  <TextInput
                    aria-label={`Куди: ${f.name}`}
                    placeholder="Куди це фото? Напр. «hero»"
                    size="S"
                    value={f.note}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setAttachments((prev) =>
                        prev.map((x) =>
                          x.id === f.id ? { ...x, note: e.target.value } : x,
                        ),
                      )
                    }
                  />
                </Box>
                <Button
                  variant="ghost"
                  size="S"
                  aria-label={`Прибрати ${f.name}`}
                  onClick={() =>
                    setAttachments((prev) => prev.filter((x) => x.id !== f.id))
                  }
                >
                  ✕
                </Button>
              </Flex>
            ))}
          </Flex>
        )}
        <Textarea
          aria-label="Повідомлення"
          placeholder="Що змінити на сайті?"
          value={input}
          onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
            setInput(e.target.value)
          }
          onKeyDown={(e: React.KeyboardEvent<HTMLTextAreaElement>) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send();
          }}
        />
        <Flex justifyContent="space-between" marginTop={2}>
          <Flex gap={2} alignItems="center">
            {MediaLibraryDialog && (
              <Button
                variant="tertiary"
                size="S"
                onClick={() => setPickerOpen(true)}
                disabled={busy || !targetKey}
                title="Обрати фото чи файли з медіатеки"
              >
                📎 Медіа
              </Button>
            )}
            <Typography variant="pi" textColor="neutral500">
              {config?.model ?? ""}
            </Typography>
          </Flex>
          <Button
            onClick={send}
            loading={busy}
            disabled={!input.trim() || !targetKey}
            title="⌘/Ctrl+Enter"
          >
            Надіслати
          </Button>
        </Flex>
        {pickerOpen && MediaLibraryDialog && (
          <MediaLibraryDialog
            allowedTypes={["images", "videos", "files", "audios"]}
            multiple
            onClose={() => setPickerOpen(false)}
            onSelectAssets={addAssets}
          />
        )}
      </Box>
    </Box>
  );

  return (
    <Layouts.Root sideNav={chatOpen && config?.enabled !== false ? chatSidebar : undefined}>
      <Page.Main>
        <Page.Title>AI Chat</Page.Title>
        <Layouts.Header
          title="AI Chat"
          subtitle="Оберіть сторінку → опишіть зміну → збережіть як чернетку → опублікуйте вручну"
          primaryAction={
            chatOpen ? undefined : (
              <Button onClick={() => setChatOpen(true)}>
                ✨ Показати AI чат
              </Button>
            )
          }
        />
        <Layouts.Content>
          {config && !config.enabled && (
            <Box marginBottom={4}>
              <Alert variant="default" title="AI чат вимкнено" closeLabel="Close">
                Увімкніть його в config/plugins.ts: ai-page-generator → config.chat (enabled: true,
                allowedContentTypes) і перезапустіть Strapi. Деталі в README пакета.
              </Alert>
            </Box>
          )}
          {config?.enabled && !config.hasApiKey && (
            <Box marginBottom={4}>
              <Alert
                variant="warning"
                title="Claude не підключено"
                closeLabel="Close"
              >
                Додайте {config.apiKeyEnvVar} у .env Strapi і перезапустіть Strapi.
              </Alert>
            </Box>
          )}
          <Box background="neutral0" padding={4} hasRadius shadow="tableShadow">
            <Flex justifyContent="space-between" marginBottom={3}>
              <Typography variant="delta">
                Превʼю
                {selected?.entry
                  ? `: ${selected.group.kind === "singleType" ? selected.group.displayName : selected.entry.title}`
                  : ""}
                {localized ? ` · ${LANG(locale)}` : ""}
              </Typography>
              <Flex gap={2}>
                {previewSrc("draft") && (
                  <Button
                    variant="tertiary"
                    size="S"
                    onClick={() => setPreviewKey((k) => k + 1)}
                  >
                    Оновити
                  </Button>
                )}
                {!chatOpen && (
                  <Button size="S" onClick={() => setChatOpen(true)}>
                    ✨ AI чат
                  </Button>
                )}
              </Flex>
            </Flex>
            {previewSrc("draft") ? (
              <DevicePreview
                srcFor={(status) => previewSrc(status)!}
                reloadKey={previewKey}
                publishedExists={publishedExists}
              />
            ) : (
              <Box padding={8} background="neutral100" hasRadius>
                <Typography textColor="neutral600" textAlign="center" tag="p">
                  {!config?.previewUrl
                    ? "Задайте previewUrl у config/plugins.ts, щоб бачити превʼю."
                    : selected?.create
                      ? "Нова сторінка: опишіть її в чаті (можна одразу кількома мовами). Превʼю зʼявиться, коли ви збережете запропоновану чернетку."
                      : missingTranslation
                        ? `Цієї сторінки ще немає мовою ${LANG(locale)}. Попросіть чат перекласти її — превʼю зʼявиться після збереження перекладу.`
                        : "Оберіть у чаті, що редагуємо — тут зʼявиться превʼю сторінки."}
                </Typography>
              </Box>
            )}
          </Box>

          <Box
            background="neutral0"
            padding={4}
            hasRadius
            shadow="tableShadow"
            marginTop={4}
          >
            <Typography variant="delta">Історія змін через чат</Typography>
            {history.length === 0 && (
              <Box marginTop={2}>
                <Typography textColor="neutral600">Поки порожньо.</Typography>
              </Box>
            )}
            {history.map((h) => (
              <Flex
                key={h.id}
                justifyContent="space-between"
                gap={2}
                paddingTop={3}
              >
                <Box>
                  <Typography fontWeight="bold">
                    {h.type === "create"
                      ? "★ "
                      : h.type === "translate"
                        ? "🌐 "
                        : ""}
                    {h.summary || h.diff.map((d) => d.path).join(", ")}
                    {h.locale && locales.length > 1
                      ? ` · ${[h.locale, ...(h.alsoLocales ?? [])].map(LANG).join(" + ")}`
                      : ""}
                  </Typography>
                  <Typography variant="pi" textColor="neutral600">
                    {" "}
                    · {new Date(h.appliedAt).toLocaleString()}
                    {h.rolledBackAt ? " · відкочено" : ""}
                  </Typography>
                </Box>
                {!h.rolledBackAt && (
                  <Button
                    variant="danger-light"
                    size="S"
                    onClick={() => rollback(h)}
                    loading={actionBusy === h.id}
                  >
                    Відкотити
                  </Button>
                )}
              </Flex>
            ))}
          </Box>
        </Layouts.Content>
      </Page.Main>
    </Layouts.Root>
  );
};
