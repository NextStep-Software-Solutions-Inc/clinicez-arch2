export type TourPlacement = 'auto' | 'top' | 'bottom' | 'left' | 'right' | 'center';

export interface TourTargetRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TourViewport {
  width: number;
  height: number;
}

export interface TourSafeInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface TourStep {
  id: string;
  /** Target anchor ID wrapped in <TourTarget id="..." />. Omit for centered intro/outro cards. */
  targetId?: string;
  title: string;
  description: string;
  badge?: string;
  placement?: TourPlacement;
  spotlightPadding?: number;
  spotlightRadius?: number;
  /** Skip step automatically if targetId is not currently mounted (e.g., hidden by breakpoint or role). */
  skipIfMissing?: boolean;
  /** Optional hook executed before measuring (e.g., switch route/tab or scroll target into view). */
  onBeforeEnter?: () => void | Promise<void>;
  /** Enables ephemeral sample preview mode for this step. */
  sampleMode?: boolean;
  /** Custom banner text shown when sample preview mode is active. */
  sampleBannerLabel?: string;
}

export interface TourDefinition {
  id: string;
  version: number;
  title: string;
  subtitle?: string;
  estimatedSeconds?: number;
  /** Enables ephemeral sample preview mode across all steps of this tour. */
  sampleMode?: boolean;
  /** Custom banner text shown when sample preview mode is active. */
  sampleBannerLabel?: string;
  steps: TourStep[];
}

export interface TourPersistenceRecord {
  completedVersion?: number;
  dismissedVersion?: number;
  updatedAt: string;
}

export type TourPersistenceMap = Record<string, TourPersistenceRecord>;

export interface TourStorageAdapter {
  getItem: (key: string) => string | null | Promise<string | null>;
  setItem: (key: string, value: string) => void | Promise<void>;
  removeItem?: (key: string) => void | Promise<void>;
}

export interface TourTheme {
  overlay: string;
  surface: string;
  border: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  onPrimary: string;
  primarySubtle: string;
  primaryBorder: string;
  surfaceSubtle: string;
  shadow: string;
  warningBg?: string;
  warningBorder?: string;
  warningText?: string;
  isDark?: boolean;
}
