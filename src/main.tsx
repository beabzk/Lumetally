import React from 'react';
import ReactDOM from 'react-dom/client';
import 'flag-icons/css/flag-icons.min.css';
import App from './App';
import { installContextMenuGuard } from './lib/menu';
import { installTooltips } from './lib/tooltips';
import './styles.css';

installContextMenuGuard();
installTooltips();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
