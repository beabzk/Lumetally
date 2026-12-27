import { Activity, ChevronDown, History, Info, Network, Settings2 } from 'lucide-react';
import { Dropdown } from './Dropdown';
import { WindowControls } from './WindowControls';
import type { Page } from '../lib/types';

const tabs = [
  { id: 'monitor', label: 'Traffic Monitor', icon: Activity },
  { id: 'connections', label: 'Connections', icon: Network },
  { id: 'history', label: 'Usage History', icon: History },
  { id: 'settings', label: 'Settings', icon: Settings2 },
] as const;

export function AppHeader({
  page,
  connected,
  captureDisabled,
  onCapture,
  onNavigate,
  onAbout,
}: {
  page: Page;
  connected: boolean;
  captureDisabled: boolean;
  onCapture: () => void;
  onNavigate: (page: Page) => void;
  onAbout: () => void;
}) {
  return (
    <header className="app-header">
      <WindowControls />
      <Dropdown
        triggerClassName="app-menu"
        triggerAriaLabel="Application menu"
        triggerContent={
          <>
            <span className="app-menu-title">
              Lumetally <ChevronDown size={11} />
            </span>
            <small>NETWORK MONITOR</small>
          </>
        }
        items={[
          {
            id: 'capture',
            label: connected ? 'Stop monitoring' : 'Start monitoring',
            enabled: !captureDisabled,
          },
          { separator: true },
          { id: 'settings', label: 'Settings', accelerator: 'Ctrl+,' },
          { id: 'about', label: 'About Lumetally', accelerator: 'F1' },
        ]}
        onSelect={(action) => {
          if (action === 'capture') onCapture();
          else if (action === 'settings') onNavigate('settings');
          else if (action === 'about') onAbout();
        }}
      />
      <nav className="main-tabs" aria-label="Main navigation">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            className={page === tab.id ? 'active' : ''}
            aria-current={page === tab.id ? 'page' : undefined}
            onClick={() => onNavigate(tab.id)}
          >
            <tab.icon size={25} strokeWidth={1.8} />
            <span>{tab.label}</span>
          </button>
        ))}
      </nav>
      <button className="header-info" aria-label="About Lumetally" title="About Lumetally" onClick={onAbout}>
        <Info size={18} />
      </button>
    </header>
  );
}
