import React from 'react';
import ReactDOM from 'react-dom/client';
import Notification from './DesktopNotification';
import './notification.css';

window.addEventListener('contextmenu', (event) => event.preventDefault());

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Notification />
  </React.StrictMode>,
);
