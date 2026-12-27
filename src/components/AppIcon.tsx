import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AppWindow, Globe2, Network } from 'lucide-react';
import { desktop } from '../lib/backend';

const icons = new Map<string, Promise<string | null>>();
export function AppIcon({ name, path }: { name: string; path?: string | null }) {
  const [icon, setIcon] = useState<string | null>(null);
  useEffect(() => {
    if (!desktop || !path) return;
    let active = true;
    let request = icons.get(path);
    if (!request) {
      request = invoke<string | null>('get_app_icon', { path }).catch(() => null);
      icons.set(path, request);
    }
    void request.then((value) => {
      if (active) setIcon(value);
    });
    return () => {
      active = false;
    };
  }, [path]);
  return icon ? (
    <img className="app-icon" src={icon} alt="" draggable={false} />
  ) : (
    <span className="app-icon fallback" title={name}>
      <AppWindow size={18} />
    </span>
  );
}

export function CountryFlag({ code }: { code?: string }) {
  return code && code !== 'ZZ' && code !== 'LAN' ? (
    <span className={`country-flag fi fi-${code.toLowerCase()}`} aria-hidden="true" />
  ) : (
    <span className={`country-flag ${code === 'LAN' ? 'lan-flag' : 'unknown-flag'}`} aria-hidden="true">
      {code === 'LAN' ? <Network size={16} /> : <Globe2 size={16} />}
    </span>
  );
}
