// Adds the Google Maps key for Android from the environment, so the key is not stored in the project.
//   Local build:  GOOGLE_MAPS_ANDROID_API_KEY=AIza... npx expo run:android
//   EAS build:    set the same variable in eas.json ("env") or as an EAS secret.
module.exports = ({ config }) => {
  const key = process.env.GOOGLE_MAPS_ANDROID_API_KEY || '';
  return {
    ...config,
    android: { ...config.android, config: { ...(config.android && config.android.config), googleMaps: key ? { apiKey: key } : undefined } },
    extra: { ...(config.extra || {}), hasMapsKey: !!key },
  };
};
