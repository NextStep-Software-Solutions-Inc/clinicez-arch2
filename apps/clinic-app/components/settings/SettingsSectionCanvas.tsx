import React from 'react';
import { View, StyleSheet, Platform } from 'react-native';
import { theme } from '../../constants/theme';
import { Card, CardContent } from '../ui/Card';
import { SkeletonList } from '../ui/Skeleton';
import { AnimatedChartPanel } from '../ui';
import type {
  ClinicSettingsRecord,
  ClinicPublishingReadiness,
  StaffMember,
  ClinicCustomFieldDefinition,
  ClinicServiceItem,
  ClinicRole,
  FacilityLicenseStatus,
  PlatformVerificationStatus,
} from '../../services/clinicService';
import type { PickedEvidenceFile } from '../../utils/directoryVerification';
import GeneralSettingsTab from './GeneralSettingsTab';
import TeleconsultationSettingsTab from './TeleconsultationSettingsTab';
import DocumentTemplatesSettingsTab from './DocumentTemplatesSettingsTab';
import FacilityReadinessTab from './FacilityReadinessTab';
import StaffManagementTab from './StaffManagementTab';
import AccessControlTab from './AccessControlTab';
import ServicesCatalogTab from './ServicesCatalogTab';
import CustomFieldsTab from './CustomFieldsTab';
import PhilHealthSettingsTab from './PhilHealthSettingsTab';
import LicenseSystemTab from './LicenseSystemTab';
import SecuritySection from './SecuritySection';
import AppUpdatesSettingsCard from './AppUpdatesSettingsCard';
import WorkstationNodeDevSection from './cards/WorkstationNodeDevSection';
import WorkstationSessionPolicyCard from './cards/WorkstationSessionPolicyCard';
import { formatPeso } from './common';
import {
  SETTINGS_SECTIONS_FLAT,
  isGeneralSettingsSectionKey,
  type SettingsTabKey,
} from './types';
import SettingsSectionHeader from './SettingsSectionHeader';
import {
  searchSettingsEntries,
  type SettingSearchEntry,
} from './settingsSearchIndex';

export interface SettingsSectionCanvasProps {
  activeTab: SettingsTabKey;
  filterQuery: string;
  isAdmin: boolean;
  showSkeletons: boolean;
  license: FacilityLicenseStatus | null;
  settings: ClinicSettingsRecord | null;
  setSettings: React.Dispatch<React.SetStateAction<ClinicSettingsRecord | null>>;
  readiness: ClinicPublishingReadiness | null;
  staff: StaffMember[];
  setStaff: React.Dispatch<React.SetStateAction<StaffMember[]>>;
  roles: ClinicRole[];
  setRoles: React.Dispatch<React.SetStateAction<ClinicRole[]>>;
  customFields: ClinicCustomFieldDefinition[];
  setCustomFields: React.Dispatch<React.SetStateAction<ClinicCustomFieldDefinition[]>>;
  services: ClinicServiceItem[];
  setServices: React.Dispatch<React.SetStateAction<ClinicServiceItem[]>>;
  settingsLoadError: string | null;
  staffLoadError: string | null;
  fieldsLoadError: string | null;
  servicesLoadError: string | null;
  clinicName: string;
  setClinicName: (v: string) => void;
  accreditationNumber: string;
  setAccreditationNumber: (v: string) => void;
  operatingHours: string;
  setOperatingHours: (v: string) => void;
  slotDuration: string;
  setSlotDuration: (v: string) => void;
  consultationFee: string;
  setConsultationFee: (v: string) => void;
  maxActiveBookings?: string;
  setMaxActiveBookings?: (v: string) => void;
  maxAdvanceBookingDays?: string;
  setMaxAdvanceBookingDays?: (v: string) => void;
  letterheadHeader: string;
  setLetterheadHeader: (v: string) => void;
  letterheadAddress: string;
  setLetterheadAddress: (v: string) => void;
  letterheadContact: string;
  setLetterheadContact: (v: string) => void;
  latitude?: number | null;
  setLatitude?: (v: number | null) => void;
  longitude?: number | null;
  setLongitude?: (v: number | null) => void;
  preferredChartLayout?: 'modal' | 'split' | 'drawer';
  setPreferredChartLayout: (v: 'modal' | 'split' | 'drawer') => void;
  specialtyMode?: 'Medical' | 'Dental' | 'Multi-Specialty';
  setSpecialtyMode: (v: 'Medical' | 'Dental' | 'Multi-Specialty') => void;
  enableDentalModule?: boolean;
  setEnableDentalModule: (v: boolean) => void;
  cashierMode?: 'ClinicDesk' | 'CashierCounter';
  setCashierMode: (v: 'ClinicDesk' | 'CashierCounter') => void;
  savingSettings: boolean;
  onSavePreferences: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onRetrySettings: () => Promise<void>;
  onRefreshServices: () => Promise<void>;
  onRefreshStaff: () => Promise<void>;
  onStaffAdded: () => Promise<void>;
  onRefreshRoles: () => Promise<void>;
  onRefreshFields: () => Promise<void>;
  onRefreshSettings: () => Promise<void>;
  onSettingsUpdated: (updated: ClinicSettingsRecord) => void;
  onRefreshVerificationState: () => Promise<void>;
  onSelectTab: (tab: SettingsTabKey) => void;
  onJumpToSetting?: (entry: SettingSearchEntry) => void;
  onClearFilter?: () => void;
  onNavigateBilling: () => void;
  onNavigatePatients: () => void;
  onOpenActivationModal: () => void;
  onRefreshLicense: () => Promise<void>;
  activeStaffCount: number;
  maxStaffSeats: number | null;
  showAddStaffModal: boolean;
  setShowAddStaffModal: (v: boolean) => void;
  showAddServiceModal: boolean;
  setShowAddServiceModal: (v: boolean) => void;
  effectiveDohLto: string;
  effectiveDohLtoExpiryDate: string | null;
  effectiveLtoProofKey: string | null;
  effectiveVerificationStatus: PlatformVerificationStatus;
  effectiveRejectionReason: string | null;
  effectiveLastSubmittedAt: string | null;
  effectiveIsDirectoryPublished: boolean;
  effectiveIsOnlineBookingPaused: boolean;
  effectiveIsWorkspaceEligible: boolean;
  verification: {
    publishingLoading: boolean;
    withdrawingLoading: boolean;
    pauseLoading: boolean;
    ltoSaving: boolean;
    ltoUploading: boolean;
    stagedLtoObjectKey: string | null;
    stagedLtoFile: PickedEvidenceFile | null;
    pendingLtoSyncFailed: boolean;
    retryingPendingSync: boolean;
    handleStagedLtoProofChange: (k: string | null, f: PickedEvidenceFile | null) => void;
    handleSaveDohLto: (
      dohLto: string,
      dohLtoExpiryDate?: string | null,
      ltoEvidenceObjectKey?: string | null,
    ) => Promise<boolean>;
    handleUploadLtoProof: (
      formData: FormData,
      options?: { stageOnly?: boolean },
    ) => Promise<boolean | string>;
    handleRetryPendingVerificationSync: () => Promise<boolean>;
    handleSubmitVerification: () => Promise<void>;
    handleWithdrawVerification: () => Promise<void>;
    handleTogglePublishDirectory: (next: boolean) => Promise<void>;
    handleToggleBookingPause: (next: boolean) => Promise<void>;
  };
}

export default function SettingsSectionCanvas(props: SettingsSectionCanvasProps) {
  const { activeTab, showSkeletons, verification } = props;

  const renderBody = () => {
    if (isGeneralSettingsSectionKey(activeTab)) {
      return (
        <GeneralSettingsTab
          activeSection={activeTab}
          filterQuery={props.filterQuery}
          onNavigateBilling={props.onNavigateBilling}
          preferredChartLayout={props.preferredChartLayout}
          setPreferredChartLayout={props.setPreferredChartLayout}
          clinicName={props.clinicName}
          setClinicName={props.setClinicName}
          accreditationNumber={props.accreditationNumber}
          setAccreditationNumber={props.setAccreditationNumber}
          operatingHours={props.operatingHours}
          setOperatingHours={props.setOperatingHours}
          slotDuration={props.slotDuration}
          setSlotDuration={props.setSlotDuration}
          consultationFee={props.consultationFee}
          setConsultationFee={props.setConsultationFee}
          maxActiveBookings={props.maxActiveBookings}
          setMaxActiveBookings={props.setMaxActiveBookings}
          maxAdvanceBookingDays={props.maxAdvanceBookingDays}
          setMaxAdvanceBookingDays={props.setMaxAdvanceBookingDays}
          letterheadHeader={props.letterheadHeader}
          setLetterheadHeader={props.setLetterheadHeader}
          letterheadAddress={props.letterheadAddress}
          setLetterheadAddress={props.setLetterheadAddress}
          letterheadContact={props.letterheadContact}
          setLetterheadContact={props.setLetterheadContact}
          latitude={props.latitude}
          setLatitude={props.setLatitude}
          longitude={props.longitude}
          setLongitude={props.setLongitude}
          savingSettings={props.savingSettings}
          onSavePreferences={props.onSavePreferences}
          showSkeletons={showSkeletons}
          settingsLoadError={props.settingsLoadError}
          settings={props.settings}
          services={props.services}
          servicesLoadError={props.servicesLoadError}
          onRefreshServices={props.onRefreshServices}
          onRefreshEod={props.onRefresh}
          formatPeso={formatPeso}
          onNavigatePatients={props.onNavigatePatients}
          specialtyMode={props.specialtyMode}
          setSpecialtyMode={props.setSpecialtyMode}
          enableDentalModule={props.enableDentalModule}
          setEnableDentalModule={props.setEnableDentalModule}
          cashierMode={props.cashierMode}
          setCashierMode={props.setCashierMode}
          onSettingsUpdated={props.onSettingsUpdated}
          platformVerificationStatus={props.effectiveVerificationStatus}
          onRefreshVerificationState={props.onRefreshVerificationState}
        />
      );
    }

    switch (activeTab) {
      case 'readiness':
        return (
          <FacilityReadinessTab
            license={props.license}
            clinicName={props.clinicName}
            letterheadAddress={props.letterheadAddress}
            letterheadContact={props.letterheadContact}
            accreditationNumber={props.accreditationNumber}
            isPhilHealthConfigured={props.settings?.isPhilHealthConfigured}
            operatingHours={props.operatingHours}
            staff={props.staff}
            services={props.services}
            roles={props.roles}
            isDirectoryPublished={props.effectiveIsDirectoryPublished}
            isOnlineBookingPaused={props.effectiveIsOnlineBookingPaused}
            isWorkspaceEligible={props.effectiveIsWorkspaceEligible}
            platformVerificationStatus={props.effectiveVerificationStatus}
            verificationRejectionReason={props.effectiveRejectionReason}
            lastVerificationSubmittedAtUtc={props.effectiveLastSubmittedAt}
            letterheadDohLto={props.effectiveDohLto}
            dohLtoExpiryDate={props.effectiveDohLtoExpiryDate}
            ltoEvidenceObjectKey={props.effectiveLtoProofKey}
            optedInCliniciansCount={props.readiness?.optedInCliniciansCount}
            optedInCliniciansReadyCount={props.readiness?.optedInCliniciansReadyCount}
            onSaveDohLto={verification.handleSaveDohLto}
            onUploadLtoProof={verification.handleUploadLtoProof}
            stagedLtoObjectKey={verification.stagedLtoObjectKey}
            stagedLtoFile={verification.stagedLtoFile}
            onStagedLtoProofChange={verification.handleStagedLtoProofChange}
            hasPendingLtoSyncError={verification.pendingLtoSyncFailed}
            onRetryPendingVerificationSync={verification.handleRetryPendingVerificationSync}
            isRetryingPendingSync={verification.retryingPendingSync}
            onSubmitVerification={verification.handleSubmitVerification}
            onWithdrawVerification={verification.handleWithdrawVerification}
            onTogglePublishDirectory={verification.handleTogglePublishDirectory}
            onToggleBookingPause={verification.handleToggleBookingPause}
            isLtoSaving={verification.ltoSaving}
            isLtoUploading={verification.ltoUploading}
            isWithdrawingVerification={verification.withdrawingLoading}
            isPublishingMutating={verification.publishingLoading}
            isBookingPauseMutating={verification.pauseLoading}
            showSkeletons={showSkeletons}
            onNavigateTab={props.onSelectTab}
            onOpenAddStaff={() => {
              props.onSelectTab('staff');
              props.setShowAddStaffModal(true);
            }}
            onOpenAddService={() => {
              props.onSelectTab('services');
              props.setShowAddServiceModal(true);
            }}
            onOpenLicenseModal={props.onOpenActivationModal}
          />
        );

      case 'documents':
        return (
          <DocumentTemplatesSettingsTab
            settings={props.settings}
            showSkeletons={showSkeletons}
            settingsLoadError={props.settingsLoadError}
            onSettingsUpdated={props.onSettingsUpdated}
            platformVerificationStatus={props.effectiveVerificationStatus}
            onRefreshVerificationState={props.onRefreshVerificationState}
            onRefreshSettings={props.onRefreshSettings}
            onNavigateTab={props.onSelectTab}
          />
        );

      case 'teleconsultation':
        return (
          <TeleconsultationSettingsTab
            settings={props.settings}
            onSettingsUpdated={props.onSettingsUpdated}
            showSkeletons={showSkeletons}
          />
        );

      case 'staff':
        return (
          <StaffManagementTab
            staff={props.staff}
            setStaff={props.setStaff}
            roles={props.roles}
            staffLoadError={props.staffLoadError}
            showSkeletons={showSkeletons}
            activeStaffCount={props.activeStaffCount}
            maxStaffSeats={props.maxStaffSeats}
            platformVerificationStatus={props.effectiveVerificationStatus}
            onRefreshVerificationState={props.onRefreshVerificationState}
            onRefreshStaff={props.onRefreshStaff}
            showAddModal={props.showAddStaffModal}
            setShowAddModal={props.setShowAddStaffModal}
            onStaffAdded={props.onStaffAdded}
          />
        );

      case 'rbac':
        return (
          <View style={styles.sectionStack}>
            <WorkstationSessionPolicyCard
              settings={props.settings}
              showSkeletons={showSkeletons}
              onSettingsUpdated={props.onSettingsUpdated}
            />
            <AccessControlTab
              roles={props.roles}
              onRefreshRoles={props.onRefreshRoles}
              loading={showSkeletons}
            />
          </View>
        );

      case 'services':
        return (
          <ServicesCatalogTab
            services={props.services}
            setServices={props.setServices}
            servicesLoadError={props.servicesLoadError}
            showSkeletons={showSkeletons}
            platformVerificationStatus={props.effectiveVerificationStatus}
            onRefreshVerificationState={props.onRefreshVerificationState}
            onRefreshServices={props.onRefreshServices}
            formatPeso={formatPeso}
            showAddModal={props.showAddServiceModal}
            setShowAddModal={props.setShowAddServiceModal}
          />
        );

      case 'fields':
        return (
          <CustomFieldsTab
            fields={props.customFields}
            setFields={props.setCustomFields}
            fieldsLoadError={props.fieldsLoadError}
            showSkeletons={showSkeletons}
            onRefreshFields={props.onRefreshFields}
          />
        );

      case 'philhealth':
        if (showSkeletons) {
          return (
            <Card testID="philhealth-tab-skeleton">
              <CardContent>
                <SkeletonList rows={4} />
              </CardContent>
            </Card>
          );
        }
        return (
          <PhilHealthSettingsTab
            accreditationNumber={props.accreditationNumber}
            clinicName={props.clinicName}
            settings={props.settings}
            settingsLoadError={props.settingsLoadError}
            onRetrySettings={props.onRetrySettings}
            services={props.services}
            servicesLoadError={props.servicesLoadError}
            showSkeletons={showSkeletons}
            onRefreshServices={props.onRefreshServices}
            onSettingsUpdated={(updated) => {
              props.onSettingsUpdated(updated);
              if (updated.accreditationNumber !== undefined) {
                props.setAccreditationNumber(updated.accreditationNumber || '');
              }
            }}
          />
        );

      case 'license':
        if (showSkeletons) {
          return (
            <Card testID="license-tab-skeleton">
              <CardContent>
                <SkeletonList rows={4} />
              </CardContent>
            </Card>
          );
        }
        return (
          <View style={styles.sectionStack}>
            <LicenseSystemTab
              license={props.license}
              clinicName={props.clinicName}
              activeStaffCount={props.activeStaffCount}
              maxStaffSeats={props.maxStaffSeats}
              onOpenActivationModal={props.onOpenActivationModal}
              onRefreshLicense={props.onRefreshLicense}
            />
            {props.isAdmin ? (
              <WorkstationNodeDevSection
                filterQuery={props.filterQuery}
                onNavigatePatients={props.onNavigatePatients}
              />
            ) : null}
            {Platform.OS !== 'web' ? (
              <>
                <SecuritySection />
                <AppUpdatesSettingsCard />
              </>
            ) : null}
          </View>
        );

      default:
        return null;
    }
  };

  const activeSectionMeta = SETTINGS_SECTIONS_FLAT.find((s) => s.key === activeTab);
  const currentTabMatches = props.filterQuery.trim()
    ? searchSettingsEntries(props.filterQuery, new Set([activeTab])).map((m) => m.entry)
    : [];

  return (
    <AnimatedChartPanel
      key={activeTab}
      testID="settings-section-animated-stage"
      style={styles.animatedStage}
    >
      {activeSectionMeta ? (
        <SettingsSectionHeader
          groupLabel={activeSectionMeta.groupLabel}
          title={activeSectionMeta.label}
          description={activeSectionMeta.description}
          filterQuery={props.filterQuery}
          matchedEntries={currentTabMatches}
          onJumpToEntry={props.onJumpToSetting}
          onClearFilter={props.onClearFilter}
        />
      ) : null}
      {renderBody()}
    </AnimatedChartPanel>
  );
}

const styles = StyleSheet.create({
  animatedStage: {
    width: '100%',
    minWidth: 0,
    gap: theme.spacing.lg,
  },
  sectionStack: {
    width: '100%',
    minWidth: 0,
    alignSelf: 'stretch',
    gap: theme.spacing.lg,
  },
});
