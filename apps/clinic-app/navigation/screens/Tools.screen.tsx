import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
} from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { Tabs, type TabOption } from '@ui';
import { ResponsiveLayout } from '@layout';
import { theme } from '@constants/theme';
import { PERMISSIONS } from '@constants/permissions';
import { useAuth } from '../../context/AuthContext';
import { useClinic } from '../../context/ClinicContext';
import {
  normalizePersistedTabValue,
  usePersistedTab,
} from '../../hooks/usePersistedTab';
import {
  getDeviceItem,
  getSessionItem,
  setDeviceItem,
} from '../../utils/deviceStorage';
import ToolsDirectoryView, {
  TOOLS_PINNED_STORAGE_BASE_KEY,
  TOOLS_RECENT_STORAGE_BASE_KEY,
} from '../../components/tools/ToolsDirectoryView';
import PhilHealthYakapToolsSection from '../../components/tools/PhilHealthYakapToolsSection';
import ClinicalCalculatorsSection from '../../components/tools/ClinicalCalculatorsSection';
import MedicalLookupsSection from '../../components/tools/MedicalLookupsSection';
import OperationsUtilitiesSection from '../../components/tools/OperationsUtilitiesSection';
import { useToolsThemeSync } from '../../components/tools/ToolsUiHelpers';
import {
  buildScopedToolsStorageKey,
  canAccessTool,
  findToolById,
  getAccessibleTools,
  getDefaultToolForTab,
  getVisibleToolTabs,
  parseStoredToolIds,
  recordRecentToolId,
  resolveAccessibleToolForTab,
  resolveToolsRouteIntent,
  togglePinnedToolId,
  type CalculatorSubTool,
  type ClinicToolDefinition,
  type ClinicToolId,
  type ClinicToolsTab,
  type LookupSubTool,
  type OperationsSubTool,
  type YakapSubTool,
} from '../../components/tools/toolsCatalog';

export interface ToolsScreenProps {
  route?: {
    params?: {
      tab?: string;
      tool?: string;
    };
  };
}

const TOOLS_TAB_STORAGE_BASE_KEY = 'clinicez_tools_active_tab';
const TOOLS_TOOL_STORAGE_BASE_KEY = 'clinicez_tools_active_tool';
const MAX_RECENT_TOOLS = 4;

const LEGACY_TAB_VALUE_ALIASES: Record<string, ClinicToolsTab> = {
  'pin-checker': 'yakap',
  gamot: 'yakap',
  masterlist: 'yakap',
};

const TOOLS_QUERY_PARAM_ALIASES = ['section'] as const;

const TOOLS_CLEANUP_PARAMS_BY_VALUE: Partial<Record<ClinicToolsTab, readonly string[]>> = {
  directory: ['tool'],
};

const toolsPathnameMatcher = (p: string) => {
  const lower = (p || '').toLowerCase();
  return lower.includes('tools') || lower.includes('yakap');
};

export default function ToolsScreen({ route: routeProp }: ToolsScreenProps = {}) {
  const navigation = useNavigation<any>();
  let hookRoute: any = null;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    hookRoute = useRoute<any>();
  } catch {
    // ignore outside NavigationContainer (e.g. unit SSR tests)
  }
  const routeParams = routeProp?.params ?? hookRoute?.params;

  const { user, permissions, can } = useAuth();
  const { settings: clinicSettings, refresh: refreshClinic } = useClinic();
  const { themeVersion, scaleSpace } = useToolsThemeSync();
  const styles = useMemo(() => createStyles(scaleSpace), [themeVersion, scaleSpace]);

  const authSubject = useMemo(
    () => ({ user, permissions, can }),
    [user, permissions, can],
  );

  const scopedClinicId = user?.clinicId ?? clinicSettings?.clinicId ?? null;
  const storageScope = useMemo(
    () => ({
      userId: user?.id ?? null,
      clinicId: scopedClinicId,
    }),
    [user?.id, scopedClinicId],
  );

  const tabStorageKey = useMemo(
    () => buildScopedToolsStorageKey(TOOLS_TAB_STORAGE_BASE_KEY, storageScope),
    [storageScope],
  );
  const toolStorageKey = useMemo(
    () => buildScopedToolsStorageKey(TOOLS_TOOL_STORAGE_BASE_KEY, storageScope),
    [storageScope],
  );
  const pinnedStorageKey = useMemo(
    () => buildScopedToolsStorageKey(TOOLS_PINNED_STORAGE_BASE_KEY, storageScope),
    [storageScope],
  );
  const recentStorageKey = useMemo(
    () => buildScopedToolsStorageKey(TOOLS_RECENT_STORAGE_BASE_KEY, storageScope),
    [storageScope],
  );

  const accessibleTools = useMemo(() => getAccessibleTools(authSubject), [authSubject]);
  const visibleTabs = useMemo(() => getVisibleToolTabs(authSubject), [authSubject]);
  const visibleTabKeys = useMemo<readonly ClinicToolsTab[]>(
    () => visibleTabs.map((t) => t.key),
    [visibleTabs],
  );
  const accessibleToolIds = useMemo<readonly ClinicToolId[]>(
    () => accessibleTools.map((t) => t.id),
    [accessibleTools],
  );

  const canAccessYakap = useMemo(
    () => canAccessTool({ permission: PERMISSIONS.yakapRead, roles: ['Doctor', 'Admin'] }, authSubject),
    [authSubject],
  );
  const canWriteYakap = useMemo(
    () =>
      canAccessTool({ permission: PERMISSIONS.yakapWrite, roles: ['Admin'] }, authSubject) ||
      canAccessTool({ permission: PERMISSIONS.yakapSubmit, roles: ['Admin'] }, authSubject),
    [authSubject],
  );
  const canAccessPediatricZScore = useMemo(
    () =>
      canAccessTool(
        { permission: PERMISSIONS.patientsRead, roles: ['Doctor', 'Nurse', 'Receptionist', 'Admin'] },
        authSubject,
      ),
    [authSubject],
  );
  const canAccessIcd10 = useMemo(
    () =>
      canAccessTool(
        { permission: PERMISSIONS.consultationsRead, roles: ['Doctor', 'Nurse', 'Admin'] },
        authSubject,
      ),
    [authSubject],
  );
  const canAccessServices = useMemo(
    () =>
      canAccessTool(
        {
          permission: PERMISSIONS.servicesRead,
          roles: ['Doctor', 'Nurse', 'Cashier', 'Receptionist', 'Admin'],
        },
        authSubject,
      ),
    [authSubject],
  );
  const canImportPatient = useMemo(
    () =>
      canAccessTool(
        { permission: PERMISSIONS.patientsWrite, roles: ['Doctor', 'Nurse', 'Receptionist', 'Admin'] },
        authSubject,
      ),
    [authSubject],
  );
  const canViewSettings = useMemo(
    () => canAccessTool({ permission: PERMISSIONS.settingsRead, roles: ['Admin'] }, authSubject),
    [authSubject],
  );
  const canManageSettings = useMemo(
    () => canAccessTool({ permission: PERMISSIONS.settingsManage, roles: ['Admin'] }, authSubject),
    [authSubject],
  );
  const canManageServices = useMemo(
    () =>
      canAccessTool({ permission: PERMISSIONS.servicesManage, roles: ['Admin'] }, authSubject) ||
      canAccessTool({ permission: PERMISSIONS.settingsManage, roles: ['Admin'] }, authSubject),
    [authSubject],
  );

  const initialPathname =
    Platform.OS === 'web' && typeof window !== 'undefined' ? window.location?.pathname : '';
  const resolvedIntent = useMemo(
    () =>
      resolveToolsRouteIntent({
        tab: routeParams?.tab,
        tool: routeParams?.tool,
        pathname: initialPathname,
      }),
    [routeParams?.tab, routeParams?.tool, initialPathname],
  );

  const safeIntentTab: ClinicToolsTab | undefined =
    resolvedIntent.tab && visibleTabKeys.includes(resolvedIntent.tab)
      ? resolvedIntent.tab
      : undefined;
  const rawRouteTabParam = routeParams?.tab ?? resolvedIntent.tab;
  const safeRouteTabParam: string | undefined =
    resolvedIntent.tab && !visibleTabKeys.includes(resolvedIntent.tab)
      ? 'directory'
      : rawRouteTabParam;
  const safeIntentTool: ClinicToolId | undefined =
    resolvedIntent.tool && accessibleToolIds.includes(resolvedIntent.tool)
      ? resolvedIntent.tool
      : undefined;

  const activeTabValueAliases = useMemo(
    () => (canAccessYakap ? LEGACY_TAB_VALUE_ALIASES : undefined),
    [canAccessYakap],
  );

  const [activeTab, setActiveTab] = usePersistedTab<ClinicToolsTab>({
    storageKey: tabStorageKey,
    allowedValues: visibleTabKeys,
    defaultValue: 'directory',
    routeParam: safeRouteTabParam,
    queryParam: 'tab',
    queryParamAliases: TOOLS_QUERY_PARAM_ALIASES,
    valueAliases: activeTabValueAliases,
    cleanupParamsByValue: TOOLS_CLEANUP_PARAMS_BY_VALUE,
    navigation,
    pathnameMatcher: toolsPathnameMatcher,
  });

  const effectiveActiveTab: ClinicToolsTab = visibleTabKeys.includes(activeTab)
    ? activeTab
    : 'directory';

  const defaultAccessibleTool: ClinicToolId =
    safeIntentTab && safeIntentTab !== 'directory'
      ? getDefaultToolForTab(safeIntentTab, accessibleTools)
      : accessibleTools[0]?.id ?? 'bmi-bsa';

  const [activeTool, setActiveTool] = usePersistedTab<ClinicToolId>({
    storageKey: toolStorageKey,
    allowedValues: accessibleToolIds,
    defaultValue: defaultAccessibleTool,
    routeParam: safeIntentTool,
    queryParam: 'tool',
    syncUrl: effectiveActiveTab !== 'directory',
    clearUrlOnInactive: true,
    navigation,
    pathnameMatcher: toolsPathnameMatcher,
  });

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);

  const [pinnedToolIds, setPinnedToolIds] = useState<ClinicToolId[]>(() =>
    parseStoredToolIds(getDeviceItem(pinnedStorageKey)),
  );
  const [recentToolIds, setRecentToolIds] = useState<ClinicToolId[]>(() =>
    parseStoredToolIds(getDeviceItem(recentStorageKey), MAX_RECENT_TOOLS),
  );

  useEffect(() => {
    setPinnedToolIds(parseStoredToolIds(getDeviceItem(pinnedStorageKey)));
  }, [pinnedStorageKey]);

  useEffect(() => {
    setRecentToolIds(parseStoredToolIds(getDeviceItem(recentStorageKey), MAX_RECENT_TOOLS));
  }, [recentStorageKey]);

  // Shared-workstation account switch guard: reload incoming staff member's scoped tab & tool
  const scopeIdentity = `${storageScope.clinicId ?? ''}|${storageScope.userId ?? ''}`;
  const prevScopeIdentityRef = useRef(scopeIdentity);
  useEffect(() => {
    if (prevScopeIdentityRef.current === scopeIdentity) return;
    const hadPreviousIdentity = prevScopeIdentityRef.current !== '|';
    prevScopeIdentityRef.current = scopeIdentity;
    if (!hadPreviousIdentity) return;

    const storedTab = normalizePersistedTabValue<ClinicToolsTab>(
      getSessionItem(tabStorageKey),
      visibleTabKeys,
      activeTabValueAliases,
    );
    const nextTab: ClinicToolsTab =
      storedTab && visibleTabKeys.includes(storedTab) ? storedTab : 'directory';
    setActiveTab(nextTab);

    if (nextTab !== 'directory') {
      const storedTool = normalizePersistedTabValue<ClinicToolId>(
        getSessionItem(toolStorageKey),
        accessibleToolIds,
      );
      const nextTool = resolveAccessibleToolForTab(
        nextTab,
        storedTool,
        authSubject,
        accessibleTools,
      );
      setActiveTool(nextTool);
    }
  }, [
    scopeIdentity,
    tabStorageKey,
    toolStorageKey,
    visibleTabKeys,
    activeTabValueAliases,
    accessibleToolIds,
    accessibleTools,
    authSubject,
    setActiveTab,
    setActiveTool,
  ]);

  // Role/permission fallback guard: restricted users never get stranded on a hidden tab
  useEffect(() => {
    if (!visibleTabKeys.includes(activeTab)) {
      setActiveTab('directory');
    }
  }, [activeTab, visibleTabKeys, setActiveTab]);

  // Align activeTool with the active category tab AND enforce RBAC access on the active tool
  useEffect(() => {
    if (effectiveActiveTab === 'directory') return;
    const currentDef = findToolById(activeTool);
    const isAllowedForTab = Boolean(
      currentDef &&
      currentDef.tab === effectiveActiveTab &&
      canAccessTool(currentDef, authSubject),
    );
    if (isAllowedForTab) return;
    const fallbackTool = getDefaultToolForTab(effectiveActiveTab, accessibleTools);
    if (fallbackTool !== activeTool) {
      setActiveTool(fallbackTool);
    }
  }, [effectiveActiveTab, activeTool, authSubject, accessibleTools, setActiveTool]);

  const recordRecentTool = useCallback(
    (toolId: ClinicToolId) => {
      setRecentToolIds((prev) => {
        const next = recordRecentToolId(prev, toolId, MAX_RECENT_TOOLS);
        setDeviceItem(recentStorageKey, JSON.stringify(next));
        return next;
      });
    },
    [recentStorageKey],
  );

  const handleTogglePinTool = useCallback(
    (toolId: ClinicToolId) => {
      setPinnedToolIds((prev) => {
        const next = togglePinnedToolId(prev, toolId);
        setDeviceItem(pinnedStorageKey, next.length > 0 ? JSON.stringify(next) : null);
        return next;
      });
    },
    [pinnedStorageKey],
  );

  const handleClearRecentTools = useCallback(() => {
    setRecentToolIds([]);
    setDeviceItem(recentStorageKey, null);
  }, [recentStorageKey]);

  const handleSelectTab = useCallback(
    (nextTab: ClinicToolsTab) => {
      if (!visibleTabKeys.includes(nextTab)) {
        setActiveTab('directory');
        return;
      }
      setActiveTab(nextTab);
      if (nextTab !== 'directory') {
        const currentToolDef = findToolById(activeTool);
        const belongsToTab = currentToolDef?.tab === nextTab;
        const allowed = currentToolDef ? canAccessTool(currentToolDef, authSubject) : false;
        if (!belongsToTab || !allowed) {
          setActiveTool(getDefaultToolForTab(nextTab, accessibleTools));
        }
      }
    },
    [visibleTabKeys, activeTool, authSubject, accessibleTools, setActiveTab, setActiveTool],
  );

  const handleSelectTool = useCallback(
    (toolId: ClinicToolId) => {
      const def = findToolById(toolId);
      if (!def || !canAccessTool(def, authSubject)) return;
      setActiveTool(toolId);
      recordRecentTool(toolId);
    },
    [authSubject, recordRecentTool, setActiveTool],
  );

  const handleOpenTool = useCallback(
    (tool: ClinicToolDefinition) => {
      if (!canAccessTool(tool, authSubject)) return;
      setActiveTab(tool.tab);
      setActiveTool(tool.id);
      recordRecentTool(tool.id);
    },
    [authSubject, recordRecentTool, setActiveTab, setActiveTool],
  );

  const handleOpenShareImport = useCallback(
    (initialToken?: string) => {
      navigation?.navigate?.('ShareImport', {
        ...(initialToken ? { initialToken } : {}),
        returnTo: 'Tools',
      });
    },
    [navigation],
  );

  const handleOpenSettingsTab = useCallback(
    (settingsTab: string) => {
      navigation?.navigate?.('Settings', { tab: settingsTab });
    },
    [navigation],
  );

  const onRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      setRefreshSignal((n) => n + 1);
      if (typeof refreshClinic === 'function') {
        await refreshClinic();
      }
    } catch {
      // ClinicContext and section views handle their own error presentation
    } finally {
      setIsRefreshing(false);
    }
  }, [refreshClinic]);

  const tabOptions = useMemo<Array<TabOption<ClinicToolsTab>>>(
    () =>
      visibleTabs.map(({ key, label, icon }) => ({
        value: key,
        label,
        icon,
        testID: `tools-tab-${key}`,
      })),
    [visibleTabs],
  );

  // Resolve effective sub-tool for each category section with strict RBAC enforcement
  const resolvedYakapTool: YakapSubTool = resolveAccessibleToolForTab<YakapSubTool>(
    'yakap',
    activeTool,
    authSubject,
    accessibleTools,
  );

  const resolvedCalculatorTool: CalculatorSubTool = resolveAccessibleToolForTab<CalculatorSubTool>(
    'calculators',
    activeTool,
    authSubject,
    accessibleTools,
  );

  const resolvedLookupTool: LookupSubTool = resolveAccessibleToolForTab<LookupSubTool>(
    'lookups',
    activeTool,
    authSubject,
    accessibleTools,
  );

  const resolvedOperationsTool: OperationsSubTool = resolveAccessibleToolForTab<OperationsSubTool>(
    'operations',
    activeTool,
    authSubject,
    accessibleTools,
  );

  return (
    <ResponsiveLayout headerTitle="Tools">
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={onRefresh}
            tintColor={theme.colors.primary}
            colors={[theme.colors.primary]}
          />
        }
      >
        {/* Top-Level Canonical Underline Tabs */}
        <Tabs
          variant="underline"
          edgeFade
          autoRevealActive
          accessibilityLabel="Clinic tools sections"
          options={tabOptions}
          value={effectiveActiveTab}
          onChange={handleSelectTab}
        />

        {effectiveActiveTab === 'directory' ? (
          <ToolsDirectoryView
            tools={accessibleTools}
            onOpenTool={handleOpenTool}
            pinnedToolIds={pinnedToolIds}
            recentToolIds={recentToolIds}
            onTogglePinTool={handleTogglePinTool}
            onClearRecentTools={handleClearRecentTools}
            storageScope={storageScope}
          />
        ) : null}

        {effectiveActiveTab === 'yakap' && canAccessYakap ? (
          <PhilHealthYakapToolsSection
            activeTool={resolvedYakapTool}
            onSelectTool={handleSelectTool}
            canAccess={canAccessYakap}
            canViewSettings={canViewSettings}
            canManageSettings={canManageSettings}
            canWriteYakap={canWriteYakap}
            onOpenSettingsTab={handleOpenSettingsTab}
            refreshSignal={refreshSignal}
          />
        ) : null}

        {effectiveActiveTab === 'calculators' ? (
          <ClinicalCalculatorsSection
            activeTool={resolvedCalculatorTool}
            onSelectTool={handleSelectTool}
            canAccessPediatricZScore={canAccessPediatricZScore}
          />
        ) : null}

        {effectiveActiveTab === 'lookups' ? (
          <MedicalLookupsSection
            activeTool={resolvedLookupTool}
            onSelectTool={handleSelectTool}
            canAccessIcd10={canAccessIcd10}
            canAccessServices={canAccessServices}
            canManageServices={canManageServices}
            onOpenSettingsTab={handleOpenSettingsTab}
            refreshSignal={refreshSignal}
          />
        ) : null}

        {effectiveActiveTab === 'operations' ? (
          <OperationsUtilitiesSection
            activeTool={resolvedOperationsTool}
            onSelectTool={handleSelectTool}
            canImportPatient={canImportPatient}
            canViewSettings={canViewSettings}
            onOpenShareImport={handleOpenShareImport}
            onOpenSettingsTab={handleOpenSettingsTab}
            refreshSignal={refreshSignal}
          />
        ) : null}
      </ScrollView>
    </ResponsiveLayout>
  );
}

function createStyles(scaleSpace: (value: number) => number) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    content: {
      padding: scaleSpace(theme.spacing.xl),
      paddingBottom: scaleSpace(theme.spacing['4xl']),
      gap: scaleSpace(theme.spacing.lg),
      width: '100%',
      maxWidth: theme.sizes.contentMaxWidth,
      alignSelf: 'center',
    },
  });
}
