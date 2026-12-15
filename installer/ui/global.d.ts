// Asset imports (Vite handles PNG/SVG as URL strings)
declare module '*.png' { const src: string; export default src; }
declare module '*.svg' { const src: string; export default src; }

// Type declarations for Electron contextBridge API exposed as window.installer

interface InstallerAPI {
  // Window
  minimize:    () => Promise<void>;
  maximize:    () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  close:       () => Promise<void>;
  openUrl:     (url: string) => Promise<void>;

  // Requirements
  checkRequirements: () => Promise<import('../core/types').RequirementsReport>;
  fixRequirement:    (id: string, pgPassword?: string) => Promise<{ ok: boolean }>;

  // Database
  testConnection: (opts: import('../core/types').DatabaseConnectionOptions) => Promise<{ ok: boolean; detail: string; ms: number }>;
  detectExistingDb: (opts: import('../core/types').DatabaseConnectionOptions) => Promise<import('../core/database/ExistingDbDetector').ExistingDbInfo>;
  installPostgres: (password: string) => Promise<void>;
  createDatabase: (opts: {
    adminOpts: import('../core/types').DatabaseConnectionOptions;
    dbName: string; appUser: string; appPassword: string;
   }) => Promise<{ ok: boolean; appPassword?: string }>;
  runMigrations: (url: string) => Promise<import('../core/types').MigrationResult>;

  // Setup
  createOrganization: (opts: {
    databaseUrl: string;
    org: import('../core/types').OrganizationSetup;
  }) => Promise<{ id: number; code: string }>;
  createUser: (opts: {
    databaseUrl: string; orgId: number;
    user: import('../core/types').FirstUserSetup;
  }) => Promise<{ id: number }>;
  seedAccounts: (url: string) => Promise<{ ok: boolean }>;

  // Services — يستخدم deploymentType + accessModes (البنية الجديدة)
  installServices: (opts: {
    installDir:     string;
    logsDir:        string;
    deploymentType: import('../core/types').DeploymentType;
    accessModes:    import('../core/types').AccessMode[];
    databaseUrl?:   string;
  }) => Promise<{ ok: boolean; backendPort?: number; frontendPort?: number }>;
  getServiceStatus: (name: string) => Promise<import('../core/types').ServiceStatus>;
  startService:     (name: string) => Promise<import('../core/types').ServiceOperationResult>;
  stopService:      (name: string) => Promise<import('../core/types').ServiceOperationResult>;
  restartService:   (name: string) => Promise<import('../core/types').ServiceOperationResult>;

  // Filesystem
  createDirectories: (paths: import('../core/types').PathsConfig) => Promise<{ ok: boolean }>;
  createShortcuts: (opts: {
    installDir: string; appExe: string; iconPath: string;
  }) => Promise<{ ok: boolean }>;
  writeRegistry: (opts: {
    installDir: string; version: string;
    uninstallExe: string; iconPath: string; sizeKB: number;
  }) => Promise<{ ok: boolean }>;

  // Health
  runHealthCheck: (opts: {
    dbOpts: import('../core/types').DatabaseConnectionOptions;
    backendPort: number; frontendPort?: number;
  }) => Promise<import('../core/types').HealthReport>;

  // Config
  getConfig:     () => Promise<import('../core/types').OneSoftConfig | null>;
  saveConfig:    (cfg: Partial<import('../core/types').OneSoftConfig>) => Promise<{ ok: boolean }>;
  verifyConfig:  (admin?: { user: string; password: string }) => Promise<{ ok: boolean; detail?: string; configPath?: string; ms?: number } | null>;
  clearConfig:   () => Promise<{ ok: boolean; detail?: string }>;

  // Upgrade
  detectVersion: () => Promise<import('../core/types').VersionInfo | null>;
  getVersion:    () => Promise<string>;
  hasMigrationCredential: () => Promise<boolean>;
  upgradePreflight: (opts: Pick<import('../core/types').DatabaseConnectionOptions, 'host' | 'port' | 'database'>) => Promise<{
    migrationCredentialValid: boolean;
    needsAdminCredential: boolean;
    ownershipDriftCount: number;
    error?: string;
  }>;
  runUpgrade:    (opts: {
    backupsDir: string;
    dbOpts: import('../core/types').DatabaseConnectionOptions;
    databaseUrl: string;
    targetVersion: string;
    backendPort?: number;
    adminDbOpts?: import('../core/types').DatabaseConnectionOptions;
    forceRoleProvision?: boolean;
  }) => Promise<{
    success: boolean;
    backupDir?: string;
    error?: string;
    stage?: string;
    migration?: string;
    rollback?: import('../core/upgrade/RollbackManager').RollbackResult;
  }>;
  rollback:      (opts: unknown) => Promise<{
    ok: boolean;
    databaseRollback: string;
    roleBootstrapRollback: string;
    ownershipRollback: string;
    serviceRollback: string;
  }>;

  // Uninstall
  uninstall: (opts: import('../core/uninstall/UninstallManager').UninstallOptions) => Promise<{ ok: boolean }>;

  // Progress stream
  onProgress: (cb: (e: import('../core/types').ProgressEvent) => void) => () => void;
}

declare global {
  interface Window {
    installer?: InstallerAPI;
  }
}

export {};
