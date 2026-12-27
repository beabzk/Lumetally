import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/roboto/400.css';
import '@fontsource/roboto/500.css';
import Notification from './DesktopNotification';
import './notification.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Notification />
  </React.StrictMode>,
);
