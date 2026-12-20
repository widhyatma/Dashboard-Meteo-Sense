// Re-export from shared singleton so PWS, devices, node-health, and admin user routes
// share a single Firebase Admin app instance.
export {
  FirebaseAdminConfigError,
  getAdminApp,
  getAdminAuth,
  getAdminFirestore,
  getAdminOAuthAccessToken,
  getAdminRtdb,
  getAdminRtdbBaseUrl,
  isFirebaseAdminConfigError,
  normalizePrivateKey,
  redactPemSecrets,
} from "@/lib/firebaseAdmin";
