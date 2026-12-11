import { Route, Routes } from 'react-router-dom';
import { Page } from '@strapi/strapi/admin';

import { ChatPage } from './ChatPage';
import { HomePage } from './HomePage';

const App = () => {
  return (
    <Routes>
      <Route index element={<HomePage />} />
      <Route path="chat" element={<ChatPage />} />
      <Route path="*" element={<Page.Error />} />
    </Routes>
  );
};

export default App;
