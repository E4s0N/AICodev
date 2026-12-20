// expo-observe's native module requires an EAS project ID during native startup and defaults to
// Expo's ingest. Keep crash reporting unavailable until aicodev has its own EAS project and
// relay credentials; never bake in or inherit the upstream project ID.
export const crashReportingAvailable = false;

export async function setCrashReportsEnabled(enabled: boolean) {
  void enabled;
}
