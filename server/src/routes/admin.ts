export default {
  type: 'admin' as const,
  routes: [
    {
      method: 'GET',
      path: '/content-types',
      handler: 'ai-page-generator.listContentTypes',
      config: {
        policies: [],
      },
    },
    {
      method: 'GET',
      path: '/content-types/:uid/schema',
      handler: 'ai-page-generator.getSchema',
      config: {
        policies: [],
      },
    },
    {
      method: 'POST',
      path: '/generate',
      handler: 'ai-page-generator.generate',
      config: {
        policies: [],
      },
    },
    {
      method: 'POST',
      path: '/create',
      handler: 'ai-page-generator.create',
      config: {
        policies: [],
      },
    },
    {
      method: 'GET',
      path: '/content-types/:uid/entries',
      handler: 'ai-page-generator.listEntries',
      config: { policies: [] },
    },
    {
      method: 'POST',
      path: '/translate',
      handler: 'ai-page-generator.translate',
      config: { policies: [] },
    },
    {
      method: 'POST',
      path: '/translations/save',
      handler: 'ai-page-generator.saveTranslations',
      config: { policies: [] },
    },
    // AI chat (config.chat)
    { method: 'GET', path: '/chat/config', handler: 'chat.config', config: { policies: [] } },
    { method: 'POST', path: '/chat/message', handler: 'chat.chat', config: { policies: [] } },
    { method: 'GET', path: '/chat/conversations', handler: 'chat.conversations', config: { policies: [] } },
    { method: 'GET', path: '/chat/conversations/:conversationId', handler: 'chat.conversation', config: { policies: [] } },
    { method: 'DELETE', path: '/chat/conversations/:conversationId', handler: 'chat.removeConversation', config: { policies: [] } },
    { method: 'GET', path: '/chat/targets', handler: 'chat.targets', config: { policies: [] } },
    { method: 'POST', path: '/chat/proposals/:id/apply', handler: 'chat.apply', config: { policies: [] } },
    { method: 'POST', path: '/chat/proposals/:id/discard', handler: 'chat.discard', config: { policies: [] } },
    { method: 'GET', path: '/chat/history', handler: 'chat.history', config: { policies: [] } },
    { method: 'POST', path: '/chat/history/:id/rollback', handler: 'chat.rollback', config: { policies: [] } },
  ],
};
