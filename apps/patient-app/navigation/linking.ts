import { getPathFromState as defaultGetPathFromState } from '@react-navigation/core';
import type { LinkingOptions } from '@react-navigation/native';
import { PLOTTABLE_VITAL_METRICS, type VitalTrendMetricKey } from '@shared/safe';
import { parseShareScopesParam, stringifyShareScopesParam } from '../services/sharing/scopes';
import { getLinkingPrefixes } from '../services/config/appConfig';
import type { RootParamList } from './Navigation';

const VALID_VITAL_METRICS = new Set<string>(PLOTTABLE_VITAL_METRICS);
const VALID_VITAL_VIEWS = new Set(['overview', 'trends', 'table', 'timeline']);

export function parseVitalInitialMetricParam(val: string): VitalTrendMetricKey | undefined {
  return VALID_VITAL_METRICS.has(val) ? (val as VitalTrendMetricKey) : undefined;
}

export function parseVitalInitialViewParam(
  val: string,
): 'overview' | 'trends' | 'table' | 'timeline' | undefined {
  return VALID_VITAL_VIEWS.has(val)
    ? (val as 'overview' | 'trends' | 'table' | 'timeline')
    : undefined;
}

export function normalizeStateParams(node: any): any {
  if (!node || typeof node !== 'object') return node;
  const routes = Array.isArray(node.routes)
    ? node.routes.map((route: any) => {
        const rawParams = route?.params;
        let nextParams = rawParams;
        if (rawParams && typeof rawParams === 'object' && !rawParams.id) {
          const derivedId =
            rawParams.clinicId ??
            rawParams.organizationId ??
            rawParams.appointmentId ??
            rawParams.provider?.id ??
            rawParams.notification?.id;
          if (derivedId) {
            nextParams = { ...rawParams, id: derivedId };
          }
        }
        return {
          ...route,
          params: nextParams,
          ...(route?.state ? { state: normalizeStateParams(route.state) } : {}),
        };
      })
    : node.routes;

  return { ...node, routes };
}

export const linking: LinkingOptions<RootParamList> = {
  prefixes: ['/', ...getLinkingPrefixes()],
  getPathFromState(state, options) {
    return defaultGetPathFromState(normalizeStateParams(state), options);
  },
  config: {
    screens: {
      Loading: 'loading',
      Onboarding: {
        screens: {
          Welcome: {
            path: '',
            alias: ['welcome'],
          },
          Onboard: {
            path: 'onboard',
            alias: ['intro'],
          },
        },
      },
      Auth: {
        screens: {
          Login: 'login',
          Signup: 'register',
          Verify: 'verify',
          ForgotPassword: 'forgot-password',
        },
      },
      SetupPIN: {
        screens: {
          CreatePIN: 'setup-pin',
        },
      },
      Main: {
        screens: {
          BottomTabs: {
            screens: {
              HomeScreen: {
                screens: {
                  Home: 'home',
                  DirectorySearch: 'search',
                },
              },
              RecordsScreen: {
                screens: {
                  FilesBrowserScreen: 'records',
                  FilesUploadScreen: 'records/upload',
                  FileViewerScreen: 'records/view/:fileId',
                  ExternalOpenConsentScreen: 'records/consent/:fileId',
                },
              },
              AppointmentsScreen: 'appointments',
              MessagesScreen: 'inbox',
            },
          },
          ProfileScreen: 'profile',
          DirectorySearchScreen: 'care-search',
          NotificationScreen: 'notifications',
          NotificationDetailScreen: 'notifications/:id',
          SettingsScreen: 'settings',
          SecuritySettingsScreen: 'settings/security',
          ChangePINScreen: 'settings/pin',
          ChangePasswordScreen: 'settings/password',
          AppearanceSettingsScreen: 'settings/appearance',
          NotificationsSettingsScreen: 'settings/notifications',
          AboutSettingsScreen: 'settings/about',
          DebugSettingsScreen: 'settings/debug',
          ExploreClinicsScreen: 'explore/clinics',
          ExploreOrgsScreen: 'explore/orgs',
          OrganizationDetailsScreen: 'explore/orgs/:id',
          ClinicDetailsScreen: 'explore/clinics/:id',
          BookingDraftScreen: 'booking/draft',
          AppointmentDetailScreen: 'appointments/:id',
          ProviderProfileScreen: 'providers/:id',
          RescheduleScreen: 'appointments/:id/reschedule',
          AttachFilesScreen: 'appointments/:id/attach-files',

          // Profile 22+ categories
          PersonalDemographicsScreen: 'profile/demographics',
          GovernmentIdsScreen: 'profile/government-ids',
          ContactInfoScreen: 'profile/contact',
          AddressesScreen: 'profile/addresses',
          EmergencyContactsScreen: 'profile/emergency-contacts',
          HealthcareProvidersScreen: 'profile/healthcare-providers',
          AllergiesScreen: 'profile/allergies',
          MedicationsScreen: 'profile/medications',
          SurgicalHistoryScreen: 'profile/surgical-history',
          PastIllnessesScreen: 'profile/past-illnesses',
          ChronicConditionsScreen: 'profile/chronic-conditions',
          DisabilitiesScreen: 'profile/disabilities',
          ImmunizationsSelfScreen: 'profile/immunizations-self',
          SocialHistoryScreen: 'profile/social-history',
          FamilyHistoryScreen: 'profile/family-history',
          OccupationScreen: 'profile/occupation',
          TravelHistoryScreen: 'profile/travel-history',
          ObstetricProfileScreen: 'profile/obstetric',
          MaleReproductiveScreen: 'profile/male-reproductive',
          DentalVisionScreen: 'profile/dental-vision',
          MentalHealthScreen: 'profile/mental-health',

          // Clinical records
          VitalSignsScreen: {
            path: 'profile/vital-signs',
            parse: {
              initialMetric: parseVitalInitialMetricParam,
              initialView: parseVitalInitialViewParam,
            },
          },
          ConsultationsScreen: 'profile/consultations',
          PrescriptionsScreen: 'profile/prescriptions',
          LabResultsScreen: 'profile/lab-results',
          ImagingResultsScreen: 'profile/imaging-results',
          VaccinationsAdministeredScreen: 'profile/vaccinations-administered',
          ClinicalAssessmentsScreen: 'profile/clinical-assessments',
          PhysicalExamScreen: 'profile/physical-exam',
          NcdQuestionnaireScreen: 'profile/ncd-questionnaire',

          // Sharing
          ShareRecordsScreen: 'share',
          ShareCodeScreen: {
            path: 'share/code',
            parse: {
              scopes: parseShareScopesParam,
            },
            stringify: {
              scopes: stringifyShareScopesParam,
            },
          },
          AccessGrantsScreen: 'share/grants',
          AccessLogScreen: 'share/log',
          MyDevicesScreen: 'settings/devices',

          // Document inbox
          DocumentsScreen: 'documents',
          LabRequestDetailScreen: 'documents/lab-requests/:id',
          UploadLabResultScreen: 'documents/lab-requests/:id/upload',
          PrescriptionDetailScreen: 'documents/prescriptions/:id',
          ExternalDispenseScreen: 'documents/prescriptions/:id/dispense',
          LabResultDetailScreen: 'documents/results/:id',
          MedicalCertificateDetailScreen: 'documents/certificates/:id',
          ReferralLetterDetailScreen: 'documents/referrals/:id',

          // Communications & Teleconsultation
          MessagesInboxScreen: 'messages',
          ConversationThreadScreen: 'messages/:conversationId',
          NewMessageInquiryScreen: 'messages/new',
          TeleconsultWaitingRoomScreen: 'teleconsult/waiting-room/:appointmentId',
          TeleconsultCallScreen: 'teleconsult/call/:callId',
          PrivacySettingsScreen: 'settings/privacy',
        },
      },
    },
  },
};
