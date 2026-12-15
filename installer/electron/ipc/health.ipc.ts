import type { IpcMain, BrowserWindow } from 'electron';
import { ConfigManager, HealthChecker } from '../../core/index.js';
import type { DatabaseConnectionOptions } from '../../core/types.js';

const checker = new HealthChecker();

export function registerHealthIpc(ipc: IpcMain, win: BrowserWindow | null) {
  ipc.handle('health:run', async (_, opts: {
    dbOpts: DatabaseConnectionOptions;
    backendPort: number;
    frontendPort?: number;
  }) => {
    // The program's own role signs in with the password the installation gave it, kept in the
    // settings — not the administrator's password of the database step.
    try {
      if (ConfigManager.exists()) {
        const saved = ConfigManager.load().database;
        if (saved?.user === opts.dbOpts.user && saved.password) opts = { ...opts, dbOpts: { ...opts.dbOpts, password: saved.password } };
      }
    } catch { /* the settings could not be read: check with what was given */ }
    return checker.runAll(opts, (result) => {
      win?.webContents.send('installer:progress', {
        level: result.status === 'healthy' ? 'success' : result.status === 'warning' ? 'warning' : 'error',
        message: `${result.label}: ${result.detail ?? result.status}${result.responseMs ? ` (${result.responseMs}ms)` : ''}`,
        timestamp: new Date().toISOString(),
      });
    });
  });
}
