import React from 'react';
import { View, StyleSheet } from 'react-native';
import { theme } from '../../constants/theme';
import { useClinic } from '../../context/ClinicContext';
import { SkeletonList, ErrorState } from '../ui';
import { AnimatedChartPanel } from './chartMotion';
import ExecutiveSummaryTab from './ExecutiveSummaryTab';
import { VitalsHistoryTab } from './vitals';
import EncountersTimelineTab from './EncountersTimelineTab';
import DiagnosticLabTab from './DiagnosticLabTab';
import NursingProceduresTab from './NursingProceduresTab';
import StatutoryImmunizationsTab from './StatutoryImmunizationsTab';
import HealthProfilesTab from './HealthProfilesTab';
import ExternalDocumentVaultTab from './ExternalDocumentVaultTab';
import AdministrativeDocumentsTab from './AdministrativeDocumentsTab';
import DentalChartTab from './DentalChartTab';
import type { ChartLayoutProps } from './types';

/**
 * Reusable tab content dispatcher shared by all 3 layout shells.
 * Ensures consistent data binding, loading skeleton, error states, and actions.
 */
export default function ChartTabContentView(props: ChartLayoutProps) {
  const {
    patient,
    patientChart,
    loadingChart = false,
    chartError = null,
    patientAttachments = [],
    activeTab,
    onTabChange,
    onRefreshChart,
    onViewPrescriptionSlip,
    onOpenExternalDispense,
    onResumeDraftConsultation,
    onViewLabSlip,
    onAttachExternalResult,
    onUploadDocument,
    onVerifyAttachment,
    onDownloadAttachment,
    onAdministerVaccine,
    onRecordHistoricalVaccine,
    onRecordAefi,
    onOrderProcedure,
    onOrderDiagnostic,
    initialVitalsSection,
    onVitalsSectionChange,
    onNavigateToVitalsSection,
    onPressRecordVitals,
  } = props;
  const { letterhead } = useClinic();

  if (loadingChart && !patientChart) {
    return (
      <View style={styles.loadingContainer}>
        <SkeletonList rows={6} />
      </View>
    );
  }

  if (chartError) {
    return (
      <View style={styles.errorContainer}>
        <ErrorState
          title="Unable to load the chart"
          message={chartError}
          onRetry={onRefreshChart}
        />
      </View>
    );
  }

  return (
    <AnimatedChartPanel key={activeTab} style={styles.container}>
      {activeTab === 'summary' && (
        <ExecutiveSummaryTab
          patient={patient}
          chart={patientChart}
          onNavigateTab={onTabChange}
          onNavigateToVitalsSection={onNavigateToVitalsSection}
          onRefreshChart={onRefreshChart}
        />
      )}
      {activeTab === 'vitals' && (
        <VitalsHistoryTab
          patient={patient}
          patientId={patient?.id}
          patientChart={patientChart}
          loading={loadingChart}
          error={chartError}
          onRetry={onRefreshChart}
          initialSection={initialVitalsSection}
          onSectionChange={onVitalsSectionChange}
          onPressRecordVitals={onPressRecordVitals}
          letterhead={letterhead}
        />
      )}
      {activeTab === 'encounters' && (
        <EncountersTimelineTab
          patient={patient}
          patientId={patient?.id}
          consultations={patientChart?.consultations || []}
          draftConsultations={patientChart?.draftConsultations || []}
          vitalsHistory={patientChart?.vitalsHistory}
          latestNcdAssessment={patientChart?.latestNcdAssessment}
          onCompareVitalsAndExams={() =>
            onNavigateToVitalsSection
              ? onNavigateToVitalsSection('physical_exam')
              : onTabChange('vitals')
          }
          onViewPrescriptionSlip={onViewPrescriptionSlip}
          onOpenExternalDispense={onOpenExternalDispense}
          onResumeDraftConsultation={onResumeDraftConsultation}
          onRefreshChart={onRefreshChart}
        />
      )}
      {activeTab === 'diagnostics' && (
        <DiagnosticLabTab
          patient={patient}
          patientId={patient?.id}
          labOrders={patientChart?.labOrdersHistory || []}
          onViewLabSlip={onViewLabSlip}
          onOpenLabSlip={(order: any) => onViewLabSlip?.(order.id)}
          onAttachExternalResult={onAttachExternalResult}
          onViewLabTrends={() =>
            onNavigateToVitalsSection
              ? onNavigateToVitalsSection('labs_ncd')
              : onTabChange('vitals')
          }
          onRefreshChart={onRefreshChart}
          onOrderDiagnostic={onOrderDiagnostic}
        />
      )}
      {activeTab === 'procedures' && (
        <NursingProceduresTab
          patient={patient}
          patientId={patient?.id}
          queueItemId={props.queueItemId ?? undefined}
          allowDuplicateActive={props.allowDuplicateActive}
          procedures={patientChart?.proceduresHistory || []}
          onOrderProcedure={onOrderProcedure}
          onRefreshChart={onRefreshChart}
        />
      )}
      {activeTab === 'immunizations' && (
        <StatutoryImmunizationsTab
          patient={patient}
          patientId={patient?.id}
          demographics={patientChart?.demographics}
          immunizations={patientChart?.immunizations || []}
          onAdministerVaccine={onAdministerVaccine}
          onRecordHistoricalVaccine={onRecordHistoricalVaccine}
          onRecordAefi={onRecordAefi}
          onRefreshChart={onRefreshChart}
          queueItemId={props.queueItemId}
        />
      )}
      {activeTab === 'profiles' && patient && (
        <HealthProfilesTab
          patient={patient}
          surgicalHistories={patientChart?.surgicalHistories}
          socialHistory={patientChart?.socialHistory}
          reproductiveHistory={patientChart?.reproductiveHistory}
          latestNcdAssessment={patientChart?.latestNcdAssessment}
          onViewRiskTrends={() =>
            onNavigateToVitalsSection
              ? onNavigateToVitalsSection('labs_ncd')
              : onTabChange('vitals')
          }
          onRefreshChart={onRefreshChart}
        />
      )}
      {activeTab === 'vault' && (
        <ExternalDocumentVaultTab
          patient={patient}
          patientId={patient?.id}
          attachments={
            patientAttachments && patientAttachments.length > 0
              ? patientAttachments
              : (patientChart?.attachments || [])
          }
          onUploadDocument={onUploadDocument}
          onVerifyAttachment={onVerifyAttachment}
          onDownloadAttachment={onDownloadAttachment}
          onRefreshChart={onRefreshChart}
        />
      )}
      {activeTab === 'documents' && (
        <AdministrativeDocumentsTab
          patient={patient}
          patientId={patient?.id}
          medicalCertificates={patientChart?.medicalCertificates || []}
          referralLetters={patientChart?.referralLetters || []}
          queueItemId={props.queueItemId}
          onRefreshChart={onRefreshChart}
        />
      )}
      {activeTab === 'dental' && (
        <DentalChartTab
          patient={patient}
          patientId={patient?.id}
          chart={patientChart}
          focusToothNumber={props.focusToothNumber}
          onOrderProcedure={props.onOrderDentalProcedure}
          onVoidCondition={props.onVoidDentalCondition}
          onRefreshChart={onRefreshChart}
        />
      )}
    </AnimatedChartPanel>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minHeight: 0,
  },
  loadingContainer: {
    padding: theme.spacing.xl,
    flex: 1,
  },
  errorContainer: {
    padding: theme.spacing.xl,
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
