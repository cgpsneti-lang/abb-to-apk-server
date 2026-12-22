const express = require("express");
const multer = require("multer");
const rateLimit = require("express-rate-limit");
const AdmZip = require("adm-zip");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const { promisify } = require("util");
const app = express();
const run = promisify(execFile);
const PORT = process.env.PORT || 8080;
const MAX_BYTES = 500 * 1024 * 1024;
const BUNDLETOOL = process.env.BUNDLETOOL_JAR || "/opt/bundletool.jar";
const ALLOWED_ORIGINS = new Set(["https://headless-eqmidukojkm-cgpsneti-1408.wix-site-host.com"]);
app.disable("x-powered-by");
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (!origin || ALLOWED_ORIGINS.has(origin)) {
    if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false }));
const upload = multer({ dest: os.tmpdir(), limits: { fileSize: MAX_BYTES, files: 1 } });
app.get("/health", (_req, res) => res.json({ ok: true, service: "aab-to-apk", engine: "Google bundletool" }));
function safeName(name) {
  return path.basename(name || "converted").replace(/[^a-zA-Z0-9._-]/g, "_").replace(/\.aab$/i, "") || "converted";
}
function sendError(res, status, message) { return res.status(status).json({ error: message }); }
app.post("/convert", upload.single("file"), async (req, res) => {
  if (!req.file) return sendError(res, 400, "Choose an .aab file first.");
  const mode = req.body.mode === "split" ? "split" : "universal";
  const original = req.file.originalname || "app.aab";
  if (!/\.aab$/i.test(original)) {
    fs.rm(req.file.path, { force: true }, () => {});
    return sendError(res, 400, "Only Android .aab files are accepted.");
  }
  const work = await fs.promises.mkdtemp(path.join(os.tmpdir(), "aab-convert-"));
  const output = path.join(work, "output.apks");
  const keystore = path.join(work, "temporary-debug.keystore");
  const appName = safeName(original);
  try {
    const fd = await fs.promises.open(req.file.path, "r");
    const signature = Buffer.alloc(4);
    await fd.read(signature, 0, 4, 0);
    await fd.close();
    if (!["504b0304", "504b0506", "504b0708"].includes(signature.toString("hex"))) {
      return sendError(res, 400, "The uploaded file does not look like a valid Android App Bundle.");
    }
    const password = crypto.randomBytes(24).toString("hex");
    const alias = "temporary";
    await run("keytool", ["-genkeypair", "-v", "-keystore", keystore, "-storepass", password,
      "-alias", alias, "-keypass", password, "-keyalg", "RSA", "-keysize", "2048",
      "-validity", "2", "-dname", "CN=Temporary Local Converter"], { timeout: 30000, maxBuffer: 1024 * 1024 });
    const args = ["-jar", BUNDLETOOL, "build-apks", "--bundle=" + req.file.path, "--output=" + output,
      "--ks=" + keystore, "--ks-key-alias=" + alias, "--ks-pass=pass:" + password, "--key-pass=pass:" + password];
    if (mode === "universal") args.push("--mode=universal");
    await run("java", args, { timeout: 12 * 60 * 1000, maxBuffer: 8 * 1024 * 1024 });
    const zip = new AdmZip(output);
    let resultPath = output;
    let resultName = appName + "-split.apks";
    let contentType = "application/zip";
    if (mode === "universal") {
      const entry = zip.getEntry("universal.apk");
      if (!entry) throw new Error("bundletool did not produce universal.apk");
      resultPath = path.join(work, appName + ".apk");
      fs.writeFileSync(resultPath, entry.getData());
      resultName = appName + ".apk";
      contentType = "application/vnd.android.package-archive";
    }
    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Disposition", 'attachment; filename="' + resultName + '"');
    res.setHeader("Cache-Control", "no-store");
    res.sendFile(resultPath, err => {
      if (err && !res.headersSent) res.status(500).end("Could not send converted file.");
      fs.rm(work, { recursive: true, force: true }, () => {});
      fs.rm(req.file.path, { force: true }, () => {});
    });
  } catch (err) {
    console.error("Conversion failed:", err && err.message ? err.message : err);
    if (!res.headersSent) sendError(res, 422, "Conversion failed. Check that this is a valid, compatible AAB file and try again.");
    fs.rm(work, { recursive: true, force: true }, () => {});
    fs.rm(req.file.path, { force: true }, () => {});
  }
});
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") return sendError(res, 413, "File is too large. Maximum upload size is 500 MB.");
  console.error(err);
  return sendError(res, 400, "Upload could not be processed.");
});
app.listen(PORT, "0.0.0.0", () => console.log("AAB converter listening on " + PORT));
