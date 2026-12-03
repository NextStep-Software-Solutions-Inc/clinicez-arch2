import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import type { PsgcLocationDto } from '@shared/safe';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  SearchBar,
  SegmentedControl,
  Select,
  SkeletonList,
  ThemedText,
} from '@ui';
import { theme } from '@constants/theme';
import { notify } from '@utils/feedback';
import { useBreakpoint } from '@utils/useBreakpoint';
import {
  clinicService,
  type ClinicServiceItem,
  type Icd10Code,
} from '../../services/clinicService';
import { locationService } from '../../services/locationService';
import { copyTextToClipboard } from '../../utils/clipboard';
import type { LookupSubTool } from './toolsCatalog';
import { FilterChip, useToolsThemeSync } from './ToolsUiHelpers';

export interface MedicalLookupsSectionProps {
  activeTool: LookupSubTool;
  onSelectTool: (tool: LookupSubTool) => void;
  canAccessIcd10: boolean;
  canAccessServices: boolean;
  refreshSignal?: number;
  /** Gates the "Manage in Settings" button (services:manage / settings:manage). */
  canManageServices?: boolean;
  /** @deprecated Prefer canManageServices. Used only as fallback when canManageServices is omitted. */
  canViewSettings?: boolean;
  onOpenSettingsTab?: (settingsTab: string) => void;
}

export const SERVICES_PAGE_SIZE = 50;

const QUICK_ICD10_TERMS = [
  { code: 'I10', label: 'I10 Hypertension' },
  { code: 'E11', label: 'E11 Type 2 DM' },
  { code: 'J06', label: 'J06 Acute URI' },
  { code: 'J45', label: 'J45 Asthma' },
  { code: 'N39', label: 'N39 UTI' },
];

export interface LatestRequestGuard {
  next: () => number;
  isCurrent: (requestId: number) => boolean;
  invalidate: () => void;
}

/**
 * Monotonic request sequence guard preventing stale slower responses
 * from overwriting newer searches or cascading selections.
 */
export function createLatestRequestGuard(): LatestRequestGuard {
  let latestId = 0;
  return {
    next: () => {
      latestId += 1;
      return latestId;
    },
    isCurrent: (requestId: number) => requestId === latestId,
    invalidate: () => {
      latestId += 1;
    },
  };
}

function formatPeso(value: number): string {
  return `₱${value.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const SERVICE_CATEGORY_LABELS: Record<string, string> = {
  all: 'All',
  consultation: 'Consultations',
  procedure: 'Procedures',
  diagnostic: 'Diagnostics',
  dental: 'Dental',
  medicine: 'Medicines',
  nursingservice: 'Nursing Services',
  other: 'Other',
};

const SYNTHETIC_NCR_DISTRICT_REGEX = /^NCR,?\s+.*District/i;

function normalizeServiceCategoryKey(cat?: string | null): string {
  const trimmed = (cat || '').trim();
  return trimmed ? trimmed.toLowerCase() : 'other';
}

function formatServiceCategory(cat?: string | null): string {
  const trimmed = (cat || '').trim();
  if (!trimmed) return 'General';
  const mapped = SERVICE_CATEGORY_LABELS[trimmed.toLowerCase()];
  if (mapped) return mapped;
  return trimmed.replace(/([a-z])([A-Z])/g, '$1 $2');
}

export function isNcrRegion(
  region?: Pick<PsgcLocationDto, 'psgcCode' | 'code' | 'name'> | null,
  regionCode?: string | null,
): boolean {
  const code = (region?.psgcCode || region?.code || regionCode || '').trim();
  if (code === '1300000000') return true;
  const name = (region?.name || '').trim();
  return /\bNCR\b|National Capital Region/i.test(name);
}

function normalizePsgcPlaceName(name: string): string {
  return name
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function extractCityBaseName(name: string): string | null {
  const norm = normalizePsgcPlaceName(name);
  const prefixMatch = norm.match(/^city of\s+(.+)$/i);
  if (prefixMatch) return prefixMatch[1].trim();
  const suffixMatch = norm.match(/^(.+?)\s+city$/i);
  if (suffixMatch) return suffixMatch[1].trim();
  return null;
}

function isDuplicateIndependentCityProvince(
  cityName?: string | null,
  provinceName?: string | null,
): boolean {
  if (!cityName || !provinceName) return false;
  const normCity = normalizePsgcPlaceName(cityName);
  const normProv = normalizePsgcPlaceName(provinceName);
  if (!normCity || !normProv) return false;
  if (normCity === normProv) return true;
  const cityBase = extractCityBaseName(cityName);
  const provBase = extractCityBaseName(provinceName);
  return Boolean(cityBase && provBase && cityBase === provBase);
}

function formatPsgcLevel(level?: string | null): string {
  if (!level) return '';
  const map: Record<string, string> = {
    Region: 'Region',
    Province: 'Province',
    CityMunicipality: 'City / Municipality',
    City: 'City',
    Municipality: 'Municipality',
    SubMunicipality: 'Sub-Municipality',
    Barangay: 'Barangay',
    SpecialGeographicArea: 'Special Geographic Area',
  };
  return map[level] ?? level.replace(/([a-z])([A-Z])/g, '$1 $2');
}

export function formatClinicServiceSummary(svc: Pick<ClinicServiceItem, 'code' | 'name' | 'category' | 'standardPrice' | 'philHealthCode'>): string {
  const parts = [
    `${svc.code} · ${svc.name}`,
    formatPeso(svc.standardPrice ?? 0),
    formatServiceCategory(svc.category),
  ];
  if (svc.philHealthCode) {
    parts.push(`PhilHealth: ${svc.philHealthCode}`);
  }
  return parts.join(' — ');
}

export function formatFullPsgcAddress(params: {
  barangay?: PsgcLocationDto | null;
  city?: PsgcLocationDto | null;
  province?: PsgcLocationDto | null;
  region?: PsgcLocationDto | null;
}): string {
  const { barangay, city, province, region } = params;
  const rawProvinceName = province?.name?.trim() || '';
  const includeProvince =
    Boolean(rawProvinceName) &&
    !SYNTHETIC_NCR_DISTRICT_REGEX.test(rawProvinceName) &&
    !isDuplicateIndependentCityProvince(city?.name, rawProvinceName);

  const names = [
    barangay?.name?.trim(),
    city?.name?.trim(),
    includeProvince ? rawProvinceName : null,
    region?.name?.trim(),
  ].filter((part): part is string => Boolean(part));

  if (names.length === 0) return '';
  const zip = barangay?.zipCode || city?.zipCode || province?.zipCode || region?.zipCode;
  return zip ? `${names.join(', ')} ${zip}` : names.join(', ');
}

type BrowseLoadingLevel = 'regions' | 'provinces' | 'cities' | 'barangays' | null;
type FailedBrowseTarget =
  | { kind: 'regions' }
  | { kind: 'region'; code: string }
  | { kind: 'province'; code: string }
  | { kind: 'city'; code: string }
  | null;

function browseLoadingLabel(level: BrowseLoadingLevel): string {
  switch (level) {
    case 'regions':
      return 'Loading regions...';
    case 'provinces':
      return 'Loading provinces...';
    case 'cities':
      return 'Loading cities & municipalities...';
    case 'barangays':
      return 'Loading barangays...';
    default:
      return '';
  }
}

async function copyText(text: string, label: string): Promise<void> {
  const copied = await copyTextToClipboard(text);
  if (copied) {
    notify.success(`${label} copied to clipboard.`);
  } else {
    notify.error(`Could not copy ${label.toLowerCase()}.`);
  }
}

export default function MedicalLookupsSection({
  activeTool,
  onSelectTool,
  canAccessIcd10,
  canAccessServices,
  refreshSignal = 0,
  canManageServices,
  canViewSettings = false,
  onOpenSettingsTab,
}: MedicalLookupsSectionProps) {
  const effectiveCanManageServices = canManageServices ?? canViewSettings;
  const { themeVersion, scaleSpace } = useToolsThemeSync();
  const styles = useMemo(() => createStyles(scaleSpace), [themeVersion, scaleSpace]);

  const { isCompact } = useBreakpoint();
  const rowStyle = isCompact ? styles.inputCol : styles.inputRow;

  const icdGuardRef = useRef<LatestRequestGuard>(createLatestRequestGuard());
  const psgcSearchGuardRef = useRef<LatestRequestGuard>(createLatestRequestGuard());
  const psgcBrowseGuardRef = useRef<LatestRequestGuard>(createLatestRequestGuard());

  useEffect(() => {
    const icdGuard = icdGuardRef.current;
    const psgcSearchGuard = psgcSearchGuardRef.current;
    const psgcBrowseGuard = psgcBrowseGuardRef.current;
    return () => {
      icdGuard.invalidate();
      psgcSearchGuard.invalidate();
      psgcBrowseGuard.invalidate();
    };
  }, []);

  const subToolOptions = useMemo(() => {
    const items: Array<{ value: LookupSubTool; label: string; icon: 'search' | 'tag' | 'mapPin' }> = [];
    if (canAccessIcd10) items.push({ value: 'icd10', label: 'ICD-10', icon: 'search' });
    if (canAccessServices) items.push({ value: 'services', label: 'Services & Pricing', icon: 'tag' });
    items.push({ value: 'psgc', label: 'PSGC Address', icon: 'mapPin' });
    return items;
  }, [canAccessIcd10, canAccessServices]);

  // ── 1. ICD-10 Lookup State ────────────────────────────────────────────────
  const [icdQuery, setIcdQuery] = useState('');
  const [icdResults, setIcdResults] = useState<Icd10Code[]>([]);
  const [icdLoading, setIcdLoading] = useState(false);
  const [icdError, setIcdError] = useState<string | null>(null);
  const [icdSearched, setIcdSearched] = useState(false);

  const runIcdSearch = useCallback(
    async (rawQuery: string) => {
      if (!canAccessIcd10) return;
      const trimmed = rawQuery.trim();
      if (trimmed.length < 2) {
        icdGuardRef.current.invalidate();
        setIcdResults([]);
        setIcdSearched(false);
        setIcdError(null);
        setIcdLoading(false);
        return;
      }

      const reqId = icdGuardRef.current.next();
      setIcdLoading(true);
      setIcdError(null);
      const [data, err] = await clinicService.searchIcd10(trimmed);
      if (!icdGuardRef.current.isCurrent(reqId)) return;

      if (err) {
        setIcdResults([]);
        setIcdError(err.message || 'Unable to search ICD-10 codes.');
      } else {
        setIcdResults(data ?? []);
      }
      setIcdSearched(true);
      setIcdLoading(false);
    },
    [canAccessIcd10],
  );

  useEffect(() => {
    if (activeTool !== 'icd10' || !canAccessIcd10) return undefined;
    const trimmed = icdQuery.trim();
    if (trimmed.length < 2) {
      icdGuardRef.current.invalidate();
      setIcdResults([]);
      setIcdSearched(false);
      setIcdError(null);
      setIcdLoading(false);
      return undefined;
    }
    const timer = setTimeout(() => {
      void runIcdSearch(trimmed);
    }, 260);
    return () => clearTimeout(timer);
  }, [activeTool, canAccessIcd10, icdQuery, runIcdSearch]);

  // ── 2. Clinic Services & Pricing State ────────────────────────────────────
  const [services, setServices] = useState<ClinicServiceItem[]>([]);
  const [servicesLoading, setServicesLoading] = useState(false);
  const [servicesLoadedOnce, setServicesLoadedOnce] = useState(false);
  const [servicesError, setServicesError] = useState<string | null>(null);
  const [serviceSearch, setServiceSearch] = useState('');
  const [serviceCategory, setServiceCategory] = useState('all');
  const [visibleServiceCount, setVisibleServiceCount] = useState(SERVICES_PAGE_SIZE);

  const loadServices = useCallback(async () => {
    if (!canAccessServices) return;
    setServicesLoading(true);
    const [data, err] = await clinicService.getServices(undefined, true);
    if (err) {
      setServicesError(err.message || 'Unable to load clinic services catalog.');
    } else {
      setServices((data ?? []).filter((s) => s.isActive !== false));
      setServicesError(null);
    }
    setServicesLoadedOnce(true);
    setServicesLoading(false);
  }, [canAccessServices]);

  useEffect(() => {
    if (activeTool === 'services' && canAccessServices && !servicesLoadedOnce) {
      void loadServices();
    }
  }, [activeTool, canAccessServices, servicesLoadedOnce, loadServices]);

  useEffect(() => {
    setVisibleServiceCount(SERVICES_PAGE_SIZE);
  }, [serviceSearch, serviceCategory]);

  const { serviceCategories, serviceCategoryCounts, serviceCategoryDisplay } = useMemo(() => {
    const counts: Record<string, number> = { all: services.length };
    const displayByKey = new Map<string, string>();
    for (const svc of services) {
      const rawCat = (svc.category || '').trim() || 'Other';
      const key = normalizeServiceCategoryKey(rawCat);
      counts[key] = (counts[key] ?? 0) + 1;
      if (!displayByKey.has(key)) {
        displayByKey.set(key, formatServiceCategory(rawCat));
      }
    }
    const sortedKeys = Array.from(displayByKey.keys()).sort((a, b) =>
      (displayByKey.get(a) ?? a).localeCompare(displayByKey.get(b) ?? b),
    );
    return {
      serviceCategories: ['all', ...sortedKeys],
      serviceCategoryCounts: counts,
      serviceCategoryDisplay: displayByKey,
    };
  }, [services]);

  const filteredServices = useMemo(() => {
    const q = serviceSearch.trim().toLowerCase();
    return services.filter((item) => {
      const rawCat = (item.category || '').trim() || 'Other';
      const catKey = normalizeServiceCategoryKey(rawCat);
      const matchesCat = serviceCategory === 'all' || catKey === serviceCategory;
      if (!matchesCat) return false;
      if (!q) return true;
      const formattedCat = formatServiceCategory(rawCat).toLowerCase();
      return (
        item.name.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q) ||
        rawCat.toLowerCase().includes(q) ||
        formattedCat.includes(q) ||
        (item.description || '').toLowerCase().includes(q) ||
        (item.philHealthCode || '').toLowerCase().includes(q) ||
        (item.philHealthDescription || '').toLowerCase().includes(q)
      );
    });
  }, [services, serviceSearch, serviceCategory]);

  const visibleServices = useMemo(
    () => filteredServices.slice(0, visibleServiceCount),
    [filteredServices, visibleServiceCount],
  );

  // ── 3. PSGC Philippine Address Lookup State ───────────────────────────────
  const [psgcMode, setPsgcMode] = useState<'search' | 'browse'>('search');
  const [psgcQuery, setPsgcQuery] = useState('');
  const [psgcResults, setPsgcResults] = useState<PsgcLocationDto[]>([]);
  const [psgcLoading, setPsgcLoading] = useState(false);
  const [psgcError, setPsgcError] = useState<string | null>(null);
  const [psgcSearched, setPsgcSearched] = useState(false);

  const [regions, setRegions] = useState<PsgcLocationDto[]>([]);
  const [provinces, setProvinces] = useState<PsgcLocationDto[]>([]);
  const [cities, setCities] = useState<PsgcLocationDto[]>([]);
  const [barangays, setBarangays] = useState<PsgcLocationDto[]>([]);
  const [selectedRegion, setSelectedRegion] = useState('');
  const [selectedProvince, setSelectedProvince] = useState('');
  const [selectedCity, setSelectedCity] = useState('');
  const [selectedBarangay, setSelectedBarangay] = useState('');
  const [regionsLoaded, setRegionsLoaded] = useState(false);
  const [browseLoadingLevel, setBrowseLoadingLevel] = useState<BrowseLoadingLevel>(null);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [failedBrowseTarget, setFailedBrowseTarget] = useState<FailedBrowseTarget>(null);

  const runPsgcSearch = useCallback(async (rawQuery: string) => {
    const trimmed = rawQuery.trim();
    if (trimmed.length < 2) {
      psgcSearchGuardRef.current.invalidate();
      setPsgcResults([]);
      setPsgcError(null);
      setPsgcSearched(false);
      setPsgcLoading(false);
      return;
    }

    const reqId = psgcSearchGuardRef.current.next();
    setPsgcLoading(true);
    setPsgcError(null);
    try {
      const list = await locationService.searchLocations(trimmed, 40, { throwOnError: true });
      if (!psgcSearchGuardRef.current.isCurrent(reqId)) return;
      setPsgcResults(list);
      setPsgcError(null);
      setPsgcSearched(true);
      setPsgcLoading(false);
    } catch (error) {
      if (!psgcSearchGuardRef.current.isCurrent(reqId)) return;
      setPsgcResults([]);
      setPsgcError(
        error instanceof Error && error.message
          ? error.message
          : 'Unable to search Philippine locations. Check your connection and try again.',
      );
      setPsgcSearched(true);
      setPsgcLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTool !== 'psgc' || psgcMode !== 'search') return undefined;
    const trimmed = psgcQuery.trim();
    if (trimmed.length < 2) {
      psgcSearchGuardRef.current.invalidate();
      setPsgcResults([]);
      setPsgcError(null);
      setPsgcSearched(false);
      setPsgcLoading(false);
      return undefined;
    }
    const timer = setTimeout(() => {
      void runPsgcSearch(trimmed);
    }, 260);
    return () => clearTimeout(timer);
  }, [activeTool, psgcMode, psgcQuery, runPsgcSearch]);

  const loadRegions = useCallback(async () => {
    const reqId = psgcBrowseGuardRef.current.next();
    setBrowseLoadingLevel('regions');
    setBrowseError(null);
    setFailedBrowseTarget(null);
    try {
      const list = await locationService.getRegions({ throwOnError: true });
      if (!psgcBrowseGuardRef.current.isCurrent(reqId)) return;
      setRegions(list);
      setRegionsLoaded(true);
      setBrowseLoadingLevel(null);
    } catch (error) {
      if (!psgcBrowseGuardRef.current.isCurrent(reqId)) return;
      setBrowseError(
        error instanceof Error && error.message
          ? error.message
          : 'Unable to load Philippine regions. Check your connection and try again.',
      );
      setFailedBrowseTarget({ kind: 'regions' });
      setBrowseLoadingLevel(null);
    }
  }, []);

  useEffect(() => {
    if (activeTool !== 'psgc' || psgcMode !== 'browse' || regionsLoaded) return;
    void loadRegions();
  }, [activeTool, psgcMode, regionsLoaded, loadRegions]);

  const lastRefreshSignalRef = useRef(refreshSignal ?? 0);
  const icdQueryRef = useRef(icdQuery);
  icdQueryRef.current = icdQuery;
  const psgcQueryRef = useRef(psgcQuery);
  psgcQueryRef.current = psgcQuery;

  useEffect(() => {
    if (!refreshSignal || refreshSignal === lastRefreshSignalRef.current) return;
    lastRefreshSignalRef.current = refreshSignal;
    if (activeTool === 'services' && canAccessServices) {
      void loadServices();
    } else if (activeTool === 'icd10' && canAccessIcd10 && icdQueryRef.current.trim().length >= 2) {
      void runIcdSearch(icdQueryRef.current);
    } else if (
      activeTool === 'psgc' &&
      psgcMode === 'search' &&
      psgcQueryRef.current.trim().length >= 2
    ) {
      void runPsgcSearch(psgcQueryRef.current);
    } else if (activeTool === 'psgc' && psgcMode === 'browse') {
      locationService.clearCache();
      void loadRegions();
    }
  }, [
    refreshSignal,
    activeTool,
    canAccessServices,
    canAccessIcd10,
    psgcMode,
    loadServices,
    runIcdSearch,
    runPsgcSearch,
    loadRegions,
  ]);

  const handleSelectRegion = useCallback(
    async (regionCode: string) => {
      setSelectedRegion(regionCode);
      setSelectedProvince('');
      setSelectedCity('');
      setSelectedBarangay('');
      setProvinces([]);
      setCities([]);
      setBarangays([]);
      setBrowseError(null);
      setFailedBrowseTarget(null);

      if (!regionCode) {
        psgcBrowseGuardRef.current.invalidate();
        setBrowseLoadingLevel(null);
        return;
      }

      const reqId = psgcBrowseGuardRef.current.next();
      const regionMatch = regions.find(
        (r) => r.psgcCode === regionCode || r.code === regionCode,
      );
      if (isNcrRegion(regionMatch, regionCode)) {
        // NCR has no provinces — bypass the 4 synthetic NCR statistical districts and load all 17 NCR cities directly
        setBrowseLoadingLevel('cities');
        try {
          const regionCities = await locationService.getCities(null, regionCode, {
            throwOnError: true,
          });
          if (!psgcBrowseGuardRef.current.isCurrent(reqId)) return;
          setProvinces([]);
          setCities(regionCities);
          setBrowseLoadingLevel(null);
        } catch (error) {
          if (!psgcBrowseGuardRef.current.isCurrent(reqId)) return;
          setBrowseError(
            error instanceof Error && error.message
              ? error.message
              : 'Unable to load cities and municipalities for the selected region.',
          );
          setFailedBrowseTarget({ kind: 'region', code: regionCode });
          setBrowseLoadingLevel(null);
        }
        return;
      }

      setBrowseLoadingLevel('provinces');
      try {
        const provs = await locationService.getProvinces(regionCode, { throwOnError: true });
        if (!psgcBrowseGuardRef.current.isCurrent(reqId)) return;
        setProvinces(provs);
        if (provs.length === 0) {
          // Independent regions without provinces
          setBrowseLoadingLevel('cities');
          const regionCities = await locationService.getCities(null, regionCode, {
            throwOnError: true,
          });
          if (!psgcBrowseGuardRef.current.isCurrent(reqId)) return;
          setCities(regionCities);
        }
        setBrowseLoadingLevel(null);
      } catch (error) {
        if (!psgcBrowseGuardRef.current.isCurrent(reqId)) return;
        setBrowseError(
          error instanceof Error && error.message
            ? error.message
            : 'Unable to load provinces and cities for the selected region.',
        );
        setFailedBrowseTarget({ kind: 'region', code: regionCode });
        setBrowseLoadingLevel(null);
      }
    },
    [regions],
  );

  const handleSelectProvince = useCallback(
    async (provinceCode: string) => {
      setSelectedProvince(provinceCode);
      setSelectedCity('');
      setSelectedBarangay('');
      setCities([]);
      setBarangays([]);
      setBrowseError(null);
      setFailedBrowseTarget(null);

      if (!provinceCode) {
        psgcBrowseGuardRef.current.invalidate();
        setBrowseLoadingLevel(null);
        return;
      }

      const reqId = psgcBrowseGuardRef.current.next();
      setBrowseLoadingLevel('cities');
      try {
        const nextCities = await locationService.getCities(
          provinceCode,
          selectedRegion || null,
          { throwOnError: true },
        );
        if (!psgcBrowseGuardRef.current.isCurrent(reqId)) return;
        setCities(nextCities);
        setBrowseLoadingLevel(null);
      } catch (error) {
        if (!psgcBrowseGuardRef.current.isCurrent(reqId)) return;
        setBrowseError(
          error instanceof Error && error.message
            ? error.message
            : 'Unable to load cities and municipalities for the selected province.',
        );
        setFailedBrowseTarget({ kind: 'province', code: provinceCode });
        setBrowseLoadingLevel(null);
      }
    },
    [selectedRegion],
  );

  const handleSelectCity = useCallback(async (cityCode: string) => {
    setSelectedCity(cityCode);
    setSelectedBarangay('');
    setBarangays([]);
    setBrowseError(null);
    setFailedBrowseTarget(null);

    if (!cityCode) {
      psgcBrowseGuardRef.current.invalidate();
      setBrowseLoadingLevel(null);
      return;
    }

    const reqId = psgcBrowseGuardRef.current.next();
    setBrowseLoadingLevel('barangays');
    try {
      const nextBarangays = await locationService.getBarangays(cityCode, { throwOnError: true });
      if (!psgcBrowseGuardRef.current.isCurrent(reqId)) return;
      setBarangays(nextBarangays);
      setBrowseLoadingLevel(null);
    } catch (error) {
      if (!psgcBrowseGuardRef.current.isCurrent(reqId)) return;
      setBrowseError(
        error instanceof Error && error.message
          ? error.message
          : 'Unable to load barangays for the selected city or municipality.',
      );
      setFailedBrowseTarget({ kind: 'city', code: cityCode });
      setBrowseLoadingLevel(null);
    }
  }, []);

  const handleResetPsgcBrowse = useCallback(() => {
    psgcBrowseGuardRef.current.invalidate();
    setSelectedRegion('');
    setSelectedProvince('');
    setSelectedCity('');
    setSelectedBarangay('');
    setProvinces([]);
    setCities([]);
    setBarangays([]);
    setBrowseError(null);
    setFailedBrowseTarget(null);
    setBrowseLoadingLevel(null);
  }, []);

  const handleRetryBrowse = useCallback(() => {
    if (!failedBrowseTarget || failedBrowseTarget.kind === 'regions') {
      void loadRegions();
      return;
    }
    if (failedBrowseTarget.kind === 'region') {
      void handleSelectRegion(failedBrowseTarget.code);
      return;
    }
    if (failedBrowseTarget.kind === 'province') {
      void handleSelectProvince(failedBrowseTarget.code);
      return;
    }
    void handleSelectCity(failedBrowseTarget.code);
  }, [
    failedBrowseTarget,
    loadRegions,
    handleSelectRegion,
    handleSelectProvince,
    handleSelectCity,
  ]);

  const selectedRegionItem = useMemo(
    () => (selectedRegion ? regions.find((r) => r.psgcCode === selectedRegion) ?? null : null),
    [selectedRegion, regions],
  );
  const selectedProvinceItem = useMemo(
    () =>
      selectedProvince ? provinces.find((p) => p.psgcCode === selectedProvince) ?? null : null,
    [selectedProvince, provinces],
  );
  const selectedCityItem = useMemo(
    () => (selectedCity ? cities.find((c) => c.psgcCode === selectedCity) ?? null : null),
    [selectedCity, cities],
  );
  const selectedBarangayItem = useMemo(
    () =>
      selectedBarangay ? barangays.find((b) => b.psgcCode === selectedBarangay) ?? null : null,
    [selectedBarangay, barangays],
  );

  const activeBrowseItem =
    selectedBarangayItem ?? selectedCityItem ?? selectedProvinceItem ?? selectedRegionItem;

  const resolvedBrowseZip =
    selectedBarangayItem?.zipCode ||
    selectedCityItem?.zipCode ||
    selectedProvinceItem?.zipCode ||
    selectedRegionItem?.zipCode ||
    null;

  const fullBrowseAddress = useMemo(
    () =>
      formatFullPsgcAddress({
        barangay: selectedBarangayItem,
        city: selectedCityItem,
        province: selectedProvinceItem,
        region: selectedRegionItem,
      }),
    [selectedBarangayItem, selectedCityItem, selectedProvinceItem, selectedRegionItem],
  );

  // ── Renderers ─────────────────────────────────────────────────────────────

  const renderIcd10 = () => {
    if (!canAccessIcd10) {
      return (
        <Card>
          <EmptyState
            icon="lock"
            title="Access restricted"
            description="Ask a clinic administrator to enable diagnosis lookup access for your account."
          />
        </Card>
      );
    }

    return (
      <Card>
        <CardHeader
          title="ICD-10 Diagnosis Lookup"
          subtitle="Search official ICD-10 diagnosis codes and descriptions."
          icon="search"
          rightAction={
            icdResults.length > 0 ? (
              <Badge label={`${icdResults.length} matches`} variant="neutral" size="sm" />
            ) : undefined
          }
        />

        <SearchBar
          placeholder="Search code or condition (e.g. I10, diabetes, pneumonia)..."
          value={icdQuery}
          onChangeText={setIcdQuery}
          loading={icdLoading}
          autoCapitalize="none"
          onSubmitEditing={() => void runIcdSearch(icdQuery)}
          accessibilityLabel="Search ICD-10 diagnosis codes"
        />

        <View style={styles.chipRow}>
          {QUICK_ICD10_TERMS.map((item) => (
            <FilterChip
              key={item.code}
              label={item.label}
              active={icdQuery.trim().toUpperCase().startsWith(item.code)}
              onPress={() => setIcdQuery(item.code)}
            />
          ))}
        </View>

        {icdLoading ? (
          <SkeletonList rows={4} rowHeight={theme.sizes.controlMd} />
        ) : icdError ? (
          <ErrorState
            compact
            title="Unable to search ICD-10"
            message={icdError}
            onRetry={() => void runIcdSearch(icdQuery)}
          />
        ) : icdResults.length > 0 ? (
          <View>
            {icdResults.map((item, idx) => (
              <View
                key={item.code}
                style={[styles.listRow, idx === icdResults.length - 1 && styles.listRowLast]}
              >
                <View style={styles.flexFill}>
                  <View style={styles.codeHeaderRow}>
                    <View style={styles.codePillPrimary}>
                      <ThemedText variant="code" color={theme.colors.primaryDark}>
                        {item.code}
                      </ThemedText>
                    </View>
                    <ThemedText variant="bodyBold" style={styles.flexFill}>
                      {item.description}
                    </ThemedText>
                  </View>
                </View>
                <Button
                  title="Copy"
                  size="sm"
                  variant="ghost"
                  icon="copy"
                  onPress={() =>
                    void copyText(`${item.code} - ${item.description}`, `ICD-10 ${item.code}`)
                  }
                />
              </View>
            ))}
            {icdResults.length >= 50 ? (
              <View style={styles.truncationNotice} testID="icd10-truncation-notice">
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Showing top 50 matches — refine your search for more specific codes
                </ThemedText>
              </View>
            ) : null}
          </View>
        ) : icdSearched ? (
          <EmptyState
            icon="search"
            title="No matching ICD-10 codes"
            description="Try a broader clinical term or a 3-character ICD-10 prefix (e.g. I10, E11, J06)."
          />
        ) : (
          <EmptyState
            icon="search"
            title="Start typing an ICD-10 code or diagnosis"
            description="Enter at least 2 characters or choose a common primary-care code above."
          />
        )}
      </Card>
    );
  };

  const renderServices = () => {
    if (!canAccessServices) {
      return (
        <Card>
          <EmptyState
            icon="lock"
            title="Access restricted"
            description="Ask a clinic administrator to enable service pricing access for your account."
          />
        </Card>
      );
    }

    const remainingServices = Math.max(0, filteredServices.length - visibleServices.length);

    return (
      <Card>
        <CardHeader
          title="Clinic Services & Pricing"
          subtitle="Read-only fee list for consultations, lab tests, procedures, and PhilHealth coverage."
          icon="tag"
          rightAction={
            <View style={styles.headerActions}>
              {!servicesLoading && !servicesError ? (
                <Badge
                  label={`${filteredServices.length} ${filteredServices.length === 1 ? 'item' : 'items'}`}
                  variant="neutral"
                  size="sm"
                />
              ) : null}
              {effectiveCanManageServices && onOpenSettingsTab ? (
                <Button
                  title="Manage in Settings"
                  size="sm"
                  variant="secondary"
                  icon="settings"
                  onPress={() => onOpenSettingsTab('services')}
                  testID="lookups-manage-services-btn"
                />
              ) : null}
            </View>
          }
        />

        {servicesLoading ? (
          <SkeletonList rows={5} rowHeight={theme.sizes.controlLg} />
        ) : servicesError ? (
          <ErrorState
            compact
            title="Unable to load clinic services"
            message={servicesError}
            onRetry={() => void loadServices()}
          />
        ) : services.length === 0 ? (
          <EmptyState
            icon="tag"
            title="No active clinic services"
            description="Configure services and fees under Settings → Services & Pricing."
            actionTitle={
              effectiveCanManageServices && onOpenSettingsTab ? 'Manage in Settings' : undefined
            }
            onAction={
              effectiveCanManageServices && onOpenSettingsTab
                ? () => onOpenSettingsTab('services')
                : undefined
            }
          />
        ) : (
          <>
            <SearchBar
              placeholder="Search service, code, description, or category..."
              value={serviceSearch}
              onChangeText={setServiceSearch}
              autoCapitalize="none"
              accessibilityLabel="Search clinic services and pricing"
            />

            <View style={styles.chipRow}>
              {serviceCategories.map((cat) => (
                <FilterChip
                  key={cat}
                  label={
                    cat === 'all'
                      ? 'All'
                      : (serviceCategoryDisplay.get(cat) ?? formatServiceCategory(cat))
                  }
                  count={serviceCategoryCounts[cat]}
                  active={serviceCategory === cat}
                  onPress={() => setServiceCategory(cat)}
                />
              ))}
            </View>

            {filteredServices.length === 0 ? (
              <EmptyState
                icon="search"
                title="No matching services"
                description="Try another search query or reset the category filter."
                actionTitle="Reset filters"
                onAction={() => {
                  setServiceSearch('');
                  setServiceCategory('all');
                }}
              />
            ) : (
              <View>
                {visibleServices.map((svc, idx) => (
                  <View
                    key={svc.id}
                    style={[
                      styles.listRow,
                      isCompact && styles.listRowCompact,
                      idx === visibleServices.length - 1 &&
                        remainingServices === 0 &&
                        styles.listRowLast,
                    ]}
                  >
                    <View style={styles.flexFill}>
                      <View style={styles.codeHeaderRow}>
                        <View style={styles.codePillNeutral}>
                          <ThemedText variant="code" color={theme.colors.textSecondary}>
                            {svc.code}
                          </ThemedText>
                        </View>
                        <ThemedText variant="bodyBold" style={styles.flexFill}>
                          {svc.name}
                        </ThemedText>
                      </View>
                      <ThemedText variant="caption" color={theme.colors.textMuted}>
                        {formatServiceCategory(svc.category)}
                        {svc.philHealthCode ? (
                          <>
                            {' · PhilHealth: '}
                            <ThemedText variant="code" color={theme.colors.textSecondary}>
                              {svc.philHealthCode}
                            </ThemedText>
                          </>
                        ) : null}
                      </ThemedText>
                    </View>
                    <View style={[styles.rowEnd, isCompact && styles.rowEndCompact]}>
                      <View style={styles.priceActionRow}>
                        <ThemedText variant="bodyBold" color={theme.colors.primary}>
                          {formatPeso(svc.standardPrice ?? 0)}
                        </ThemedText>
                        <Button
                          title="Copy"
                          size="sm"
                          variant="ghost"
                          icon="copy"
                          onPress={() =>
                            void copyText(formatClinicServiceSummary(svc), `Service ${svc.code}`)
                          }
                        />
                      </View>
                      {svc.isPhilHealthFormulary || svc.isNurseOrderable ? (
                        <View style={styles.badgeRow}>
                          {svc.isPhilHealthFormulary ? (
                            <Badge label="Yakap Formulary" variant="success" size="xs" />
                          ) : null}
                          {svc.isNurseOrderable ? (
                            <Badge label="Nurse Orderable" variant="info" size="xs" />
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  </View>
                ))}

                {remainingServices > 0 ? (
                  <View style={styles.paginationFooter}>
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      Showing {visibleServices.length} of {filteredServices.length} services
                    </ThemedText>
                    <Button
                      title={`Show more (${Math.min(SERVICES_PAGE_SIZE, remainingServices)} more)`}
                      size="sm"
                      variant="secondary"
                      onPress={() => setVisibleServiceCount((c) => c + SERVICES_PAGE_SIZE)}
                    />
                  </View>
                ) : null}
              </View>
            )}
          </>
        )}
      </Card>
    );
  };

  const renderPsgc = () => (
    <Card>
      <CardHeader
        title="Philippine Address & PSGC Lookup"
        subtitle="Find official 10-digit Philippine address codes (Region, Province, City/Municipality, Barangay)."
        icon="mapPin"
        rightAction={
          psgcMode === 'browse' && selectedRegion ? (
            <Button
              title="Reset"
              size="sm"
              variant="ghost"
              onPress={handleResetPsgcBrowse}
            />
          ) : undefined
        }
      />

      <SegmentedControl
        accessibilityLabel="PSGC lookup mode"
        options={[
          { value: 'search', label: 'Quick Search', icon: 'search' },
          { value: 'browse', label: 'Browse Hierarchy', icon: 'list' },
        ]}
        value={psgcMode}
        onChange={setPsgcMode}
      />

      {psgcMode === 'search' ? (
        <>
          <SearchBar
            placeholder="Search barangay, city, or province (e.g. Makati, Lahug)..."
            value={psgcQuery}
            onChangeText={setPsgcQuery}
            loading={psgcLoading}
            autoCapitalize="none"
            onSubmitEditing={() => void runPsgcSearch(psgcQuery)}
            accessibilityLabel="Search Philippine PSGC locations"
          />

          {psgcLoading ? (
            <SkeletonList rows={4} rowHeight={theme.sizes.controlMd} />
          ) : psgcError ? (
            <ErrorState
              compact
              title="Unable to search Philippine locations"
              message={psgcError}
              onRetry={() => void runPsgcSearch(psgcQuery)}
            />
          ) : psgcResults.length > 0 ? (
            <View>
              {psgcResults.map((loc, idx) => (
                <View
                  key={`${loc.psgcCode}-${loc.level}`}
                  style={[styles.listRow, idx === psgcResults.length - 1 && styles.listRowLast]}
                >
                  <View style={styles.flexFill}>
                    <View style={styles.codeHeaderRow}>
                      <ThemedText variant="bodyBold">{loc.name}</ThemedText>
                      {loc.level ? (
                        <Badge label={formatPsgcLevel(loc.level)} variant="info" size="xs" />
                      ) : null}
                    </View>
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      {'PSGC '}
                      <ThemedText variant="code" color={theme.colors.textSecondary}>
                        {loc.psgcCode}
                      </ThemedText>
                      {loc.zipCode ? ` · ZIP ${loc.zipCode}` : ''}
                    </ThemedText>
                  </View>
                  <Button
                    title="Copy code"
                    size="sm"
                    variant="ghost"
                    icon="copy"
                    onPress={() => void copyText(loc.psgcCode, `PSGC ${loc.psgcCode}`)}
                  />
                </View>
              ))}
            </View>
          ) : psgcSearched ? (
            <EmptyState
              icon="mapPin"
              title="No matching Philippine locations"
              description="Check the spelling or switch to Browse Hierarchy to navigate by Region and Province."
            />
          ) : (
            <EmptyState
              icon="mapPin"
              title="Search Philippine locations by name"
              description="Type at least 2 characters to find barangays, cities, provinces, and their 10-digit PSGC codes."
            />
          )}
        </>
      ) : (
        <View style={styles.browseStack}>
          {browseLoadingLevel === 'regions' && regions.length === 0 ? (
            <SkeletonList rows={3} rowHeight={theme.sizes.controlMd} />
          ) : browseError && regions.length === 0 ? (
            <ErrorState
              compact
              title="Unable to load Philippine regions"
              message={browseError}
              onRetry={handleRetryBrowse}
            />
          ) : (
            <>
              <View style={rowStyle}>
                <View style={styles.flexFill}>
                  <Select
                    label="Region"
                    placeholder="Select region..."
                    value={selectedRegion}
                    onSelect={(v) => void handleSelectRegion(v)}
                    options={regions.map((r) => ({ value: r.psgcCode, label: r.name }))}
                  />
                </View>
                {provinces.length > 0 ? (
                  <View style={styles.flexFill}>
                    <Select
                      label="Province"
                      placeholder="Select province..."
                      value={selectedProvince}
                      onSelect={(v) => void handleSelectProvince(v)}
                      options={provinces.map((p) => ({ value: p.psgcCode, label: p.name }))}
                    />
                  </View>
                ) : null}
              </View>

              {cities.length > 0 || barangays.length > 0 ? (
                <View style={rowStyle}>
                  {cities.length > 0 ? (
                    <View style={styles.flexFill}>
                      <Select
                        label="City / Municipality"
                        placeholder="Select city or municipality..."
                        value={selectedCity}
                        onSelect={(v) => void handleSelectCity(v)}
                        options={cities.map((c) => ({ value: c.psgcCode, label: c.name }))}
                      />
                    </View>
                  ) : null}
                  {barangays.length > 0 ? (
                    <View style={styles.flexFill}>
                      <Select
                        label="Barangay"
                        placeholder="Select barangay..."
                        value={selectedBarangay}
                        onSelect={setSelectedBarangay}
                        options={barangays.map((b) => ({ value: b.psgcCode, label: b.name }))}
                      />
                    </View>
                  ) : null}
                </View>
              ) : null}

              {browseLoadingLevel !== null && regions.length > 0 ? (
                <View style={styles.inlineLoadingRow}>
                  <ActivityIndicator size="small" color={theme.colors.primary} />
                  <ThemedText variant="small" color={theme.colors.textSecondary}>
                    {browseLoadingLabel(browseLoadingLevel)}
                  </ThemedText>
                </View>
              ) : null}

              {browseError && regions.length > 0 ? (
                <ErrorState
                  compact
                  title="Unable to load location hierarchy"
                  message={browseError}
                  onRetry={handleRetryBrowse}
                />
              ) : null}

              {activeBrowseItem ? (
                <View style={[styles.psgcSummaryBox, isCompact && styles.psgcSummaryBoxCompact]}>
                  <View style={styles.flexFill}>
                    <ThemedText variant="bodyBold">{activeBrowseItem.name}</ThemedText>
                    {fullBrowseAddress && fullBrowseAddress !== activeBrowseItem.name ? (
                      <ThemedText variant="small" color={theme.colors.textSecondary}>
                        {fullBrowseAddress}
                      </ThemedText>
                    ) : null}
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      {'Official PSGC Code: '}
                      <ThemedText variant="code" color={theme.colors.primaryDark}>
                        {activeBrowseItem.psgcCode}
                      </ThemedText>
                      {activeBrowseItem.level ? ` · ${formatPsgcLevel(activeBrowseItem.level)}` : ''}
                      {resolvedBrowseZip ? ` · ZIP ${resolvedBrowseZip}` : ''}
                    </ThemedText>
                  </View>
                  <View style={styles.psgcSummaryActions}>
                    <Button
                      title="Copy PSGC"
                      size="sm"
                      variant="secondary"
                      icon="copy"
                      onPress={() =>
                        void copyText(activeBrowseItem.psgcCode, `PSGC ${activeBrowseItem.psgcCode}`)
                      }
                    />
                    {fullBrowseAddress ? (
                      <Button
                        title="Copy full address"
                        size="sm"
                        variant="secondary"
                        icon="copy"
                        onPress={() => void copyText(fullBrowseAddress, 'Full address')}
                      />
                    ) : null}
                  </View>
                </View>
              ) : null}
            </>
          )}
        </View>
      )}
    </Card>
  );

  return (
    <View style={styles.container}>
      <SegmentedControl
        accessibilityLabel="Medical reference lookups"
        options={subToolOptions}
        value={activeTool}
        onChange={onSelectTool}
      />

      {activeTool === 'icd10' ? renderIcd10() : null}
      {activeTool === 'services' ? renderServices() : null}
      {activeTool === 'psgc' ? renderPsgc() : null}
    </View>
  );
}

function createStyles(scaleSpace: (value: number) => number) {
  return StyleSheet.create({
    container: {
      gap: scaleSpace(theme.spacing.lg),
    },
    flexFill: {
      flex: 1,
      minWidth: 0,
    },
    headerActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
    },
    inputRow: {
      flexDirection: 'row',
      gap: scaleSpace(theme.spacing.sm),
      alignItems: 'flex-end',
    },
    inputCol: {
      flexDirection: 'column',
      gap: scaleSpace(theme.spacing.sm),
    },
    chipRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: scaleSpace(theme.spacing.sm),
    },
    listRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.md),
      paddingVertical: scaleSpace(theme.spacing.md),
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.borderLight,
    },
    listRowCompact: {
      flexDirection: 'column',
      alignItems: 'stretch',
      gap: scaleSpace(theme.spacing.sm),
    },
    listRowLast: {
      borderBottomWidth: 0,
      paddingBottom: 0,
    },
    codeHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
      flexWrap: 'wrap',
    },
    codePillPrimary: {
      paddingVertical: Math.max(2, Math.round(scaleSpace(theme.spacing.xs) / 2)),
      paddingHorizontal: scaleSpace(theme.spacing.sm),
      borderRadius: theme.radii.sm,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.primaryBorder,
      backgroundColor: theme.colors.primaryLight,
    },
    codePillNeutral: {
      paddingVertical: Math.max(2, Math.round(scaleSpace(theme.spacing.xs) / 2)),
      paddingHorizontal: scaleSpace(theme.spacing.sm),
      borderRadius: theme.radii.sm,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceSubtle,
    },
    rowEnd: {
      alignItems: 'flex-end',
      gap: scaleSpace(theme.spacing.xs),
    },
    rowEndCompact: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
    },
    priceActionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
    },
    badgeRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'flex-end',
      gap: scaleSpace(theme.spacing.xs),
    },
    paginationFooter: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
      paddingTop: scaleSpace(theme.spacing.md),
    },
    truncationNotice: {
      paddingTop: scaleSpace(theme.spacing.sm),
    },
    browseStack: {
      gap: scaleSpace(theme.spacing.md),
    },
    inlineLoadingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
      paddingVertical: scaleSpace(theme.spacing.xs),
    },
    psgcSummaryBox: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: scaleSpace(theme.spacing.md),
      padding: scaleSpace(theme.spacing.md),
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.primaryBorder,
      backgroundColor: theme.colors.primarySubtle,
    },
    psgcSummaryBoxCompact: {
      flexDirection: 'column',
      alignItems: 'stretch',
    },
    psgcSummaryActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: scaleSpace(theme.spacing.sm),
    },
  });
}
