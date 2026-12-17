/** Saved AI chat conversations. Internal: hidden from the Content Manager and the Content-Type Builder. */
const chatConversation = {
  kind: 'collectionType',
  collectionName: 'ai_page_generator_chats',
  info: {
    singularName: 'chat-conversation',
    pluralName: 'chat-conversations',
    displayName: 'AI chat conversation',
  },
  options: { draftAndPublish: false },
  pluginOptions: {
    'content-manager': { visible: false },
    'content-type-builder': { visible: false },
  },
  attributes: {
    chatId: { type: 'string', unique: true, required: true },
    /** Admin user id. Every user sees only their own conversations. */
    userId: { type: 'string', required: true },
    title: { type: 'string' },
    /** Bumped on every save, so an instance notices when its in-memory copy is stale. */
    revision: { type: 'integer', default: 0 },
    lastMessageAt: { type: 'datetime' },
    /** JSON kept as text: jsonb would reorder keys and break the "entry changed meanwhile" comparison. */
    target: { type: 'text' },
    state: { type: 'text' },
  },
};

export default { 'chat-conversation': { schema: chatConversation } };
