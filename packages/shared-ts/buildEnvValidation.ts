/**
 * Strict build & deployment environment validator for Clinic EZ frontend apps.
 * Runtime implementation lives in ./buildEnvValidation.cjs so Node.js CJS loaders
 * (such as @expo/require-utils loading app.config.ts) can require it directly.
 */
export {
  isPlaceholderHost,
  validateApexDomainValue,
  validateHttpUrlValue,
  validateSubdomainLabelValue,
  validateSubdomainListValue,
  validateClinicAppBuildEnv,
  validatePatientAppBuildEnv,
} from './buildEnvValidation.cjs';
