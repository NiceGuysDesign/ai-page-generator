import { Page } from '@strapi/strapi/admin';
import { Route, Routes } from 'react-router-dom';

import { ChatPage } from './ChatPage';

/** Mounted by the "AI Chat" menu link at /plugins/ai-page-generator/chat/*. */
const ChatApp = () => (
  <Routes>
    <Route index element={<ChatPage />} />
    <Route path="*" element={<Page.Error />} />
  </Routes>
);

export default ChatApp;
