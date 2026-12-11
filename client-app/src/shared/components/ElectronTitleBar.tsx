import { useState, useEffect } from 'react';

interface ElectronAPI {
  minimize:    () => Promise<void>;
  maximize:    () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  close:       () => Promise<void>;
  getVersion:  () => Promise<string>;
  onFullScreenChange?: (changed: (on: boolean) => void) => (() => void) | void;
}

function getElectronAPI(): ElectronAPI | null {
  const win = window as unknown as { erpAPI?: ElectronAPI; installer?: ElectronAPI };
  return win.erpAPI ?? win.installer ?? null;
}

export default function ElectronTitleBar() {
  const [isMaximized, setIsMaximized] = useState(false);
  const [hovered, setHovered] = useState<'min' | 'max' | 'close' | null>(null);
  const [version, setVersion] = useState<string>('');
  // In full screen, as at a till, the window has no bar at all.
  const [full, setFull] = useState(false);
  useEffect(() => { const off = getElectronAPI()?.onFullScreenChange?.(setFull); return () => { if (typeof off === 'function') off(); }; }, []);
  useEffect(() => { document.documentElement.classList.toggle('electron-full', full); }, [full]);

  useEffect(() => {
    const api = getElectronAPI();
    if (!api) return;
    // Reserve a dedicated strip for the titlebar so app content never sits under it
    document.documentElement.classList.add('electron-shell');
    api.isMaximized().then(setIsMaximized).catch(() => {});
    api.getVersion().then(setVersion).catch(() => {});
    return () => document.documentElement.classList.remove('electron-shell');
  }, []);

  const api = getElectronAPI();
  if (!api || full) return null;

  const handleMinimize = () => api.minimize();
  const handleMaximize = async () => {
    await api.maximize();
    setIsMaximized(await api.isMaximized());
  };
  const handleClose = () => api.close();

  const iconColor = (btn: 'min' | 'max' | 'close') =>
    hovered === 'close' && btn === 'close' ? '#fff' : 'currentColor';

  const btnBg = (btn: 'min' | 'max' | 'close') => {
    if (hovered !== btn) return 'transparent';
    return btn === 'close' ? '#C42B1C' : 'rgba(120,120,120,0.18)';
  };

  const dragStyle: React.CSSProperties & { WebkitAppRegion?: string } = {
    position: 'fixed',
    top: 0, left: 0, right: 0,
    height: 32,
    zIndex: 99999,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    background: 'var(--background, var(--tone-F7F5F1))',
    borderBottom: '1px solid var(--border, var(--tone-E2DDD3))',
    userSelect: 'none',
    WebkitAppRegion: 'drag',
  };

  const noDragStyle: React.CSSProperties & { WebkitAppRegion?: string } = {
    display: 'flex',
    WebkitAppRegion: 'no-drag',
  };

  return (
    <div style={dragStyle}>
      {/* App name + version — left side */}
      <span style={{
        fontSize: 12, fontWeight: 600, paddingLeft: 12,
        color: 'rgba(60,60,60,0.55)', letterSpacing: 0.2,
        pointerEvents: 'none',
      }}>
        OneSoft ERP{version ? ` v${version}` : ''}
      </span>

      <div style={noDragStyle}>

        {/* Minimize */}
        <button
          onClick={handleMinimize}
          onMouseEnter={() => setHovered('min')}
          onMouseLeave={() => setHovered(null)}
          title="تصغير"
          style={{
            width: 46, height: 32, border: 'none', outline: 'none',
            background: btnBg('min'), cursor: 'default',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            transition: 'background 0.1s', color: 'rgba(80,80,80,0.85)',
          }}
        >
          <svg width="10" height="1" viewBox="0 0 10 1">
            <rect width="10" height="1" fill={iconColor('min')} />
          </svg>
        </button>

        {/* Maximize / Restore */}
        <button
          onClick={handleMaximize}
          onMouseEnter={() => setHovered('max')}
          onMouseLeave={() => setHovered(null)}
          title={isMaximized ? 'استعادة' : 'تكبير'}
          style={{
            width: 46, height: 32, border: 'none', outline: 'none',
            background: btnBg('max'), cursor: 'default',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            transition: 'background 0.1s', color: 'rgba(80,80,80,0.85)',
          }}
        >
          {isMaximized ? (
            <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
              <rect x="3" y="0" width="8" height="8" stroke={iconColor('max')} strokeWidth="1" />
              <rect x="0" y="3" width="8" height="8" fill="var(--background,#fff)" stroke={iconColor('max')} strokeWidth="1" />
            </svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
              <rect x="0.5" y="0.5" width="9" height="9" stroke={iconColor('max')} strokeWidth="1" />
            </svg>
          )}
        </button>

        {/* Close */}
        <button
          onClick={handleClose}
          onMouseEnter={() => setHovered('close')}
          onMouseLeave={() => setHovered(null)}
          title="إغلاق"
          style={{
            width: 46, height: 32, border: 'none', outline: 'none',
            background: btnBg('close'), cursor: 'default',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            transition: 'background 0.1s', color: 'rgba(80,80,80,0.85)',
          }}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
            <line x1="0" y1="0" x2="10" y2="10" stroke={iconColor('close')} strokeWidth="1.2" strokeLinecap="round" />
            <line x1="10" y1="0" x2="0" y2="10" stroke={iconColor('close')} strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </button>

      </div>
    </div>
  );
}
