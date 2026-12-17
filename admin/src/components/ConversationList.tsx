import { Box, Button, Flex, Loader, Typography } from "@strapi/design-system";

export type ConversationSummary = {
  id: string;
  title: string;
  target: { uid: string; documentId?: string; title?: string; locale?: string } | null;
  lastMessageAt: string;
};

/** The editor's earlier chats: open one to continue it, or delete it. */
export const ConversationList = ({
  items,
  currentId,
  busyId,
  targetLabel,
  onOpen,
  onDelete,
}: {
  /** null while loading */
  items: ConversationSummary[] | null;
  currentId: string | null;
  busyId: string | null;
  targetLabel: (target: ConversationSummary["target"]) => string;
  onOpen: (id: string) => void;
  onDelete: (item: ConversationSummary) => void;
}) => (
  <Flex
    direction="column"
    alignItems="stretch"
    gap={2}
    padding={4}
    style={{ flex: 1, overflowY: "auto" }}
  >
    <Typography variant="sigma" textColor="neutral600">
      Попередні чати
    </Typography>
    {items === null && <Loader small />}
    {items?.length === 0 && (
      <Typography textColor="neutral600">
        Збережених чатів ще немає. Чат зʼявиться тут після першої відповіді.
      </Typography>
    )}
    {items?.map((c) => {
      const label = targetLabel(c.target);
      return (
        <Flex
          key={c.id}
          gap={1}
          alignItems="center"
          background={c.id === currentId ? "primary100" : "neutral100"}
          hasRadius
        >
          <Box
            tag="button"
            type="button"
            onClick={() => onOpen(c.id)}
            disabled={busyId !== null}
            padding={3}
            style={{
              flex: 1,
              minWidth: 0,
              textAlign: "left",
              background: "none",
              border: 0,
              cursor: busyId ? "wait" : "pointer",
            }}
          >
            <Typography
              fontWeight="bold"
              ellipsis
              title={c.title}
              style={{ display: "block" }}
            >
              {c.title || "Без назви"}
            </Typography>
            <Typography
              variant="pi"
              textColor="neutral600"
              ellipsis
              style={{ display: "block" }}
            >
              {label ? `${label} · ` : ""}
              {new Date(c.lastMessageAt).toLocaleString([], {
                day: "2-digit",
                month: "2-digit",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </Typography>
          </Box>
          <Button
            variant="ghost"
            size="S"
            aria-label={`Видалити чат «${c.title}»`}
            title="Видалити чат"
            disabled={busyId !== null}
            onClick={() => onDelete(c)}
          >
            ✕
          </Button>
        </Flex>
      );
    })}
  </Flex>
);
