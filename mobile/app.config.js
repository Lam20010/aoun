// Adds the optional Google Maps key for Android from the environment (never committed).
module.exports = ({ config }) => {
  const key = process.env.GOOGLE_MAPS_API_KEY || '';
  return {
    ...config,
    android: { ...config.android, ...(key ? { config: { googleMaps: { apiKey: key } } } : {}) },
    extra: { ...config.extra,
      ...(process.env.AOUN_API_BASE ? { apiBase: process.env.AOUN_API_BASE } : {}),
      ...(process.env.EXPO_PUBLIC_EAS_PROJECT_ID ? { eas: { projectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID } } : {}),
      hasGoogleMapsKey: !!key, simulatorCall: process.env.PLATFORM_NAME === 'iphonesimulator' || process.env.AOUN_CALL_DEMO === '1' },
  };
};
