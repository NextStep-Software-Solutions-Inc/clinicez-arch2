import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { useWindowDimensions } from 'react-native';
import { theme } from '../constants/theme';
import { getDeviceItem, setDeviceItem } from '../utils/deviceStorage';

export type SidebarMode = 'open' | 'icon';

export const SIDEBAR_MODE_STORAGE_KEY = 'clinicez_workstation_sidebar_mode';

export interface SidebarContextValue {
  mode: SidebarMode;
  isOpen: boolean;
  isIcon: boolean;
  isClosed: boolean;
  setMode: (mode: SidebarMode) => void;
  toggleMode: () => void;
  cycleMode: () => void;
  openSidebar: () => void;
  collapseToIcon: () => void;
  closeSidebar: () => void;
}

const DEFAULT_SIDEBAR_CONTEXT: SidebarContextValue = {
  mode: 'open',
  isOpen: true,
  isIcon: false,
  isClosed: false,
  setMode: () => {},
  toggleMode: () => {},
  cycleMode: () => {},
  openSidebar: () => {},
  collapseToIcon: () => {},
  closeSidebar: () => {},
};

const SidebarContext = createContext<SidebarContextValue>(DEFAULT_SIDEBAR_CONTEXT);

export const useSidebar = () => useContext(SidebarContext);

function isValidMode(val: any): val is SidebarMode {
  return val === 'open' || val === 'icon';
}

export function SidebarProvider({ children }: { children: React.ReactNode }) {
  const { width } = useWindowDimensions();
  const isTabletWidth = width >= theme.breakpoints.tablet && width < theme.breakpoints.desktop;
  const prevTabletRef = React.useRef(isTabletWidth);

  const [mode, setModeState] = useState<SidebarMode>(() => {
    // Tablet widths (<1024px) always start in compact icon rail so content has breathing room
    if (width < theme.breakpoints.desktop) {
      return 'icon';
    }
    const saved = getDeviceItem(SIDEBAR_MODE_STORAGE_KEY);
    if (isValidMode(saved)) {
      return saved;
    }
    return 'open';
  });

  // React smoothly when crossing the 1024px tablet/desktop boundary
  useEffect(() => {
    if (prevTabletRef.current === isTabletWidth) return;
    prevTabletRef.current = isTabletWidth;
    if (isTabletWidth) {
      setModeState('icon');
    } else if (width >= theme.breakpoints.desktop) {
      const saved = getDeviceItem(SIDEBAR_MODE_STORAGE_KEY);
      setModeState(isValidMode(saved) ? saved : 'open');
    }
  }, [isTabletWidth, width]);

  const setMode = useCallback((newMode: SidebarMode) => {
    setModeState(newMode);
    if (width >= theme.breakpoints.desktop) {
      setDeviceItem(SIDEBAR_MODE_STORAGE_KEY, newMode);
    }
  }, [width]);

  const cycleMode = useCallback(() => {
    setMode(mode === 'open' ? 'icon' : 'open');
  }, [mode, setMode]);

  const toggleMode = cycleMode;

  const openSidebar = useCallback(() => setMode('open'), [setMode]);
  const collapseToIcon = useCallback(() => setMode('icon'), [setMode]);
  // Workstation no longer supports a closed drawer state; alias to collapsed icon rail for safety
  const closeSidebar = collapseToIcon;

  const value = useMemo<SidebarContextValue>(
    () => ({
      mode,
      isOpen: mode === 'open',
      isIcon: mode === 'icon',
      isClosed: false,
      setMode,
      toggleMode,
      cycleMode,
      openSidebar,
      collapseToIcon,
      closeSidebar,
    }),
    [mode, setMode, toggleMode, cycleMode, openSidebar, collapseToIcon, closeSidebar],
  );

  return <SidebarContext.Provider value={value}>{children}</SidebarContext.Provider>;
}

export default SidebarContext;
