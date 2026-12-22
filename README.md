# AAB to APK conversion backend

Uses Google's bundletool to build a signed universal APK or APK-set archive from an Android App Bundle.

- GET /health — health check
- POST /convert — multipart fields: file (.aab), mode (universal or split)
- Universal mode returns .apk; split mode returns .apks.

Each conversion creates a temporary debug signing key and deletes it. The output is installable for testing but is NOT signed with the app's original Play App Signing key and cannot update an existing Play Store installation. A production release needs the original signing key handled through a separate secure signing workflow.

Uploads and temporary files are deleted after the response. Upload limit: 500 MB; per-IP request limit: 10 per 15 minutes. Free hosting may sleep when idle and time out on very large bundles.
