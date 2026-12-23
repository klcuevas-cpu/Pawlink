# PawLink owner app: Android

This is the same React Native (Expo) app as the iOS version: same `App.js`, same `data.js`, same clinic database.
Every Android-specific change in `App.js` is guarded by `Platform`, so you can use this `App.js` for iOS as well.

## 1. One-time setup
1. Install Node 20+.
2. Copy your artwork into `assets/` (see `assets/README.txt`).
3. In this folder run: `npm install`

## 2. Try it on a phone
- Quickest: install **Expo Go** from Google Play, run `npx expo start`, scan the QR code.
  Good for a quick look. Notifications and maps can behave differently inside Expo Go, so judge those from a real build (below).
- Real build with every feature: `npx eas-cli@latest login`, then `npx eas-cli@latest build --platform android --profile preview`.
  This makes an `.apk` you can install on any Android phone. No Android Studio needed.

### Get the APK without installing anything (GitHub)
1. Put this folder in a new (private) GitHub repository. Make sure your artwork from step 1 is in `assets/` before you push.
2. Repo > Actions > **Build Android APK** > Run workflow. After about 10 to 15 minutes, download **pawlink-apk** from the finished run and unzip it.
3. Send the `.apk` to your phone and open it. Android asks you to allow "install unknown apps" once.
(Optional: add your Maps key as a repository secret named `GOOGLE_MAPS_ANDROID_API_KEY`.) This APK is signed with a debug key, which is fine for testing but not for Google Play. Use the EAS production build for Play.

## 3. Google Maps key (needed for the maps)
Android maps use Google Maps. Without a key the app still works, and the map areas show a "Open Google Maps" link instead.
1. Google Cloud Console: create a project, enable **Maps SDK for Android**, create an API key (restrict it to package `com.pawlink.owner`).
2. Give it to the build: EAS: add an environment variable named `GOOGLE_MAPS_ANDROID_API_KEY` to your project at expo.dev (Project > Environment variables) for the preview and production environments.
   Local build: `GOOGLE_MAPS_ANDROID_API_KEY=AIza... npx expo run:android`.

## 4. Before publishing on Google Play
- Change `android.package` (and `ios.bundleIdentifier`) in `app.json` if `com.pawlink.owner` is not yours. It cannot be changed after publishing.
- Build with `--profile production` (makes an `.aab`), then upload to Play Console. Play requires a privacy policy because the app uses camera, location and notifications.
- Dose reminders use inexact alarms (no special permission), so a reminder can arrive a few minutes late on some phones. If you need exact times, add `android.permission.SCHEDULE_EXACT_ALARM` to `app.json`. Google Play restricts that permission to apps whose main purpose is alarms or calendars, so check the policy first.

## What is the same as iOS
Login and accounts, pets and records, bookings, PawSOS, clinics, PawMarket, community, PawPharmacy (prescriptions, orders and refills, pharmacy finder, uploads, dose schedule with reminders) and PawAlert (lost-pet alerts, QR, sharing). Cloud sync uses the same database layout (`LAYOUT 2`) as the vet portal. The app now also tells the portal which platform it runs on (`meta/app.platform`).

## What differs on Android
- Maps need the Google Maps key above.
- Back button: goes to the previous screen (iOS has no back button).
- Prescription photos from the gallery use Android's built-in photo picker, so no storage permission is requested.
- Dose-reminder notifications use an Android notification channel called "Dose reminders". Android 13+ asks for notification permission when the owner turns reminders on.
