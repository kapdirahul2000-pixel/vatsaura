const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const https = require("https");
const nodemailer = require("nodemailer");
const bcrypt = require("bcryptjs");
const Razorpay = require("razorpay");
const shortid = require("shortid");
const cloudinary = require("cloudinary").v2;
const multer = require("multer");
const firebaseAdmin = require("firebase-admin");

dotenv.config();
dotenv.config({ path: path.resolve(__dirname, ".env") });
// Load root .env as a fallback for values not defined in backend/.env.
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const cloudinaryCloudName = String(
  process.env.CLOUDINARY_CLOUD_NAME || "dcm5dhh8e"
).trim();

cloudinary.config({
  cloud_name: cloudinaryCloudName,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

const productsMemoryStore = [];

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 }
});

const app = express();

const allowedOrigins = [
  "http://localhost:3000",
  "http://localhost:3003",
  "https://vatsaura.in",
  "https://www.vatsaura.in"
];

const corsOptions = {
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(String(origin).replace(/\/$/, ""))) {
      callback(null, true);
      return;
    }

    callback(null, false);
  },
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  optionsSuccessStatus: 204
};

// Razorpay Instance (Replace with your actual keys from Razorpay dashboard)
const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET
});

const DEFAULT_ADMIN_EMAILS = [
  "kapdirahul2000@gmail.com",
  "vatsaurateam@gmail.com"
];

const FIREBASE_SECURETOKEN_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
const FIREBASE_CERT_CACHE_MS = 60 * 60 * 1000;
const PUBLIC_STORE_COLLECTION = "appState";
const PUBLIC_STORE_DOCUMENT = "primary";
const STORE_BASE_URL = "https://vatsaura.in";
const DEFAULT_BRAND_NAME = "Vatsaura";
const DEFAULT_OPENAI_SEO_MODEL = "gpt-4o-mini";
const DEFAULT_FIREBASE_PROJECT_ID = "vastraauraapp";
const DEFAULT_FIREBASE_WEB_API_KEY = "AIzaSyAFtIKgn6BpGUkstAm-8dmESBgMy48H6Sg";
let firebaseSecureTokenCertCache = {
  expiresAt: 0,
  certs: null
};

const isPlaceholderFirebaseValue = (value) =>
  /your-project-id|your-service-account-email|example/i.test(String(value || "").trim());

const getFirebasePrivateKey = () =>
  String(process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n");

const getFirebaseProjectId = () =>
  String(
    process.env.REACT_APP_FIREBASE_PROJECT_ID ||
      process.env.FIREBASE_PROJECT_ID ||
      DEFAULT_FIREBASE_PROJECT_ID
  ).trim();

const getFirebaseWebApiKey = () =>
  String(
    process.env.REACT_APP_FIREBASE_API_KEY ||
      process.env.FIREBASE_API_KEY ||
      DEFAULT_FIREBASE_WEB_API_KEY
  ).trim();

const getFirebaseServiceAccount = () => {
  const rawServiceAccount = String(
    process.env.FIREBASE_SERVICE_ACCOUNT || process.env.FIREBASE_SERVICE_ACCOUNT_JSON || ""
  ).trim();

  if (rawServiceAccount) {
    const parsed = JSON.parse(rawServiceAccount);
    if (
      isPlaceholderFirebaseValue(parsed.project_id) ||
      isPlaceholderFirebaseValue(parsed.client_email)
    ) {
      return null;
    }

    return {
      ...parsed,
      private_key: String(parsed.private_key || "").replace(/\\n/g, "\n")
    };
  }

  const projectId = String(
    process.env.FIREBASE_PROJECT_ID || process.env.REACT_APP_FIREBASE_PROJECT_ID || ""
  ).trim();
  const clientEmail = String(process.env.FIREBASE_CLIENT_EMAIL || "").trim();
  const privateKey = getFirebasePrivateKey();

  if (
    projectId &&
    clientEmail &&
    privateKey &&
    !isPlaceholderFirebaseValue(projectId) &&
    !isPlaceholderFirebaseValue(clientEmail)
  ) {
    return {
      project_id: projectId,
      client_email: clientEmail,
      private_key: privateKey
    };
  }

  return null;
};

const initializeFirebaseAdmin = () => {
  if (firebaseAdmin.apps.length) {
    return firebaseAdmin.app();
  }

  const serviceAccount = getFirebaseServiceAccount();

  if (!serviceAccount) {
    throw new Error("Firebase Admin SDK credentials are not configured.");
  }

  return firebaseAdmin.initializeApp({
    credential: firebaseAdmin.credential.cert(serviceAccount)
  });
};

const decodeBase64Url = (value) => {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const padding = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  return Buffer.from(`${normalized}${padding}`, "base64").toString("utf8");
};

const fetchJson = (url) =>
  new Promise((resolve, reject) => {
    https
      .get(url, (response) => {
        let data = "";

        response.on("data", (chunk) => {
          data += chunk;
        });

        response.on("end", () => {
          if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
            reject(new Error(`Request failed with status ${response.statusCode || "unknown"}.`));
            return;
          }

          try {
            resolve(JSON.parse(data));
          } catch (error) {
            reject(new Error(`Unable to parse JSON response: ${error.message}`));
          }
        });
      })
      .on("error", reject);
  });

const decodeFirestoreValue = (value) => {
  if (!value || typeof value !== "object") {
    return null;
  }

  if ("nullValue" in value) {
    return null;
  }

  if ("stringValue" in value) {
    return String(value.stringValue || "");
  }

  if ("booleanValue" in value) {
    return Boolean(value.booleanValue);
  }

  if ("integerValue" in value) {
    return Number(value.integerValue) || 0;
  }

  if ("doubleValue" in value) {
    return Number(value.doubleValue) || 0;
  }

  if ("timestampValue" in value) {
    return String(value.timestampValue || "");
  }

  if ("mapValue" in value) {
    const fields = value.mapValue?.fields || {};
    return Object.fromEntries(
      Object.entries(fields).map(([key, entry]) => [key, decodeFirestoreValue(entry)])
    );
  }

  if ("arrayValue" in value) {
    return Array.isArray(value.arrayValue?.values)
      ? value.arrayValue.values.map((entry) => decodeFirestoreValue(entry))
      : [];
  }

  return null;
};

const decodeFirestoreDocument = (document) => {
  const fields = document?.fields;

  if (!fields || typeof fields !== "object") {
    return null;
  }

  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, decodeFirestoreValue(value)])
  );
};

const loadPublicStoreSnapshotFromFirestoreRest = async () => {
  const projectId = getFirebaseProjectId();
  const apiKey = getFirebaseWebApiKey();

  if (!projectId || !apiKey) {
    throw new Error("Firebase public document API credentials are not configured.");
  }

  const document = await fetchJson(
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}/databases/(default)/documents/${encodeURIComponent(
      PUBLIC_STORE_COLLECTION
    )}/${encodeURIComponent(PUBLIC_STORE_DOCUMENT)}?key=${encodeURIComponent(apiKey)}`
  );

  return decodeFirestoreDocument(document);
};

const getFirebaseSecureTokenCerts = async () => {
  if (firebaseSecureTokenCertCache.certs && firebaseSecureTokenCertCache.expiresAt > Date.now()) {
    return firebaseSecureTokenCertCache.certs;
  }

  const certs = await fetchJson(FIREBASE_SECURETOKEN_CERTS_URL);

  firebaseSecureTokenCertCache = {
    certs,
    expiresAt: Date.now() + FIREBASE_CERT_CACHE_MS
  };

  return certs;
};

const verifyFirebaseTokenWithPublicCerts = async (token) => {
  const projectId = getFirebaseProjectId();

  if (!projectId) {
    throw new Error("Firebase project ID is not configured.");
  }

  const parts = String(token || "").split(".");
  if (parts.length !== 3) {
    throw new Error("Malformed Firebase ID token.");
  }

  let header;
  let payload;
  try {
    header = JSON.parse(decodeBase64Url(parts[0]));
    payload = JSON.parse(decodeBase64Url(parts[1]));
  } catch (error) {
    throw new Error(`Unable to decode Firebase ID token: ${error.message}`);
  }

  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("Unexpected Firebase ID token header.");
  }

  if (payload.aud !== projectId) {
    throw new Error("Firebase ID token project mismatch.");
  }

  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error("Unexpected Firebase ID token issuer.");
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp <= nowSeconds) {
    throw new Error("Firebase ID token has expired.");
  }

  if (typeof payload.iat !== "number" || payload.iat > nowSeconds + 60) {
    throw new Error("Firebase ID token issued-at time is invalid.");
  }

  const certs = await getFirebaseSecureTokenCerts();
  const cert = certs[header.kid];

  if (!cert) {
    firebaseSecureTokenCertCache = { certs: null, expiresAt: 0 };
    const refreshedCerts = await getFirebaseSecureTokenCerts();
    const refreshedCert = refreshedCerts[header.kid];

    if (!refreshedCert) {
      throw new Error("Firebase signing certificate not found for token.");
    }

    const verifier = crypto.createVerify("RSA-SHA256");
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();

    if (!verifier.verify(refreshedCert, parts[2], "base64")) {
      throw new Error("Firebase ID token signature is invalid.");
    }

    return payload;
  }

  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();

  if (!verifier.verify(cert, parts[2], "base64")) {
    throw new Error("Firebase ID token signature is invalid.");
  }

  return payload;
};

const decodeFirebaseIdToken = async (token) => {
  try {
    initializeFirebaseAdmin();
    return await firebaseAdmin.auth().verifyIdToken(token);
  } catch (error) {
    const message = String(error?.message || error || "");
    const missingAdminCredentials =
      /Firebase Admin SDK credentials are not configured|Failed to parse private key|Failed to determine service account|project ID|client email/i.test(
        message
      );

    if (!missingAdminCredentials) {
      throw error;
    }

    return verifyFirebaseTokenWithPublicCerts(token);
  }
};

const parseEmailList = (value, fallback = DEFAULT_ADMIN_EMAILS) => {
  const configuredValues = String(value || "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);

  return [...configuredValues, ...fallback].filter(
    (entry, index, array) => entry && array.indexOf(entry) === index
  );
};

const configuredAdminEmails = parseEmailList(
  process.env.ADMIN_EMAILS || process.env.ADMIN_OWNER_EMAIL || process.env.REACT_APP_ADMIN_OWNER_EMAIL
);

const config = {
  port: Number(process.env.PORT || process.env.SERVER_PORT || 4000),
  clientOrigin: String(process.env.CLIENT_ORIGIN || "").trim(),
  appName: String(process.env.APP_NAME || "Vatsaura").trim(),
  ownerEmails: configuredAdminEmails,
  ownerEmail: configuredAdminEmails[0] || DEFAULT_ADMIN_EMAILS[0],
  ownerPhone: String(process.env.ADMIN_OWNER_PHONE || "").trim(),
  otpLength: Math.max(4, Math.min(8, Number(process.env.ADMIN_OTP_LENGTH || 6))),
  otpTtlMs: Math.max(1, Number(process.env.ADMIN_OTP_TTL_MINUTES || 5)) * 60 * 1000,
  sessionTtlMs: Math.max(5, Number(process.env.ADMIN_SESSION_TTL_MINUTES || 120)) * 60 * 1000,
  userSessionTtlMs: Math.max(30, Number(process.env.USER_SESSION_TTL_MINUTES || 1440)) * 60 * 1000,
  dataFile: path.resolve(
    process.cwd(),
    String(process.env.ADMIN_SECURITY_DATA_FILE || "data/admin-security.json")
  ),
  otpLogFile: path.resolve(
    __dirname,
    String(process.env.ADMIN_OTP_LOG_FILE || "admin-otp.log")
  ),
  userDataFile: path.resolve(
    process.cwd(),
    String(process.env.USER_AUTH_DATA_FILE || "data/user-auth.json")
  ),
  smtp: {
    host: String(process.env.SMTP_HOST || "").trim(),
    port: Number(process.env.SMTP_PORT || 587),
    secure: String(process.env.SMTP_SECURE || "false").trim().toLowerCase() === "true",
    user: String(process.env.SMTP_USER || process.env.EMAIL_USER || "").trim(),
    pass: String(process.env.SMTP_PASS || process.env.EMAIL_PASS || "").trim(),
    from: String(process.env.SMTP_FROM || process.env.SMTP_USER || process.env.EMAIL_USER || "").trim()
  },
  invoiceWebhook: {
    url: String(process.env.APPS_SCRIPT_INVOICE_URL || "").trim(),
    secret: String(process.env.APPS_SCRIPT_INVOICE_SECRET || "").trim()
  },
  twilio: {
    accountSid: String(process.env.TWILIO_ACCOUNT_SID || "").trim(),
    authToken: String(process.env.TWILIO_AUTH_TOKEN || "").trim(),
    from: String(process.env.TWILIO_FROM || "").trim()
  },
  openai: {
    apiKey: String(process.env.OPENAI_API_KEY || "").trim(),
    model: String(process.env.OPENAI_SEO_MODEL || DEFAULT_OPENAI_SEO_MODEL).trim()
  }
};

const defaultSecurityStore = () => ({
  password: "",
  pin: "",
  passwordHash: "",
  pinHash: "",
  passwordEnabled: true,
  pinEnabled: false,
  activeAuthMethod: "password",
  otpPreferences: {
    email: true,
    sms: false
  },
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString()
});

const sessions = new Map();
const challenges = new Map();
const userSessions = new Map();
const rateLimitBuckets = new Map();

// 1. Configure CORS middleware
app.use(cors(corsOptions));

// 2. Handle preflight requests for all routes
app.options("*", cors(corsOptions));

// 3. Body parser middleware
app.use(
  express.json({
    limit: "1mb"
  })
);

const authRateLimiter = ({ windowMs = 15 * 60 * 1000, max = 25 } = {}) => (req, res, next) => {
  const key = `${req.ip || req.socket?.remoteAddress || "unknown"}:${req.path}`;
  const now = Date.now();
  const bucket = rateLimitBuckets.get(key) || { count: 0, resetAt: now + windowMs };

  if (bucket.resetAt <= now) {
    bucket.count = 0;
    bucket.resetAt = now + windowMs;
  }

  bucket.count += 1;
  rateLimitBuckets.set(key, bucket);

  if (bucket.count > max) {
    res.status(429).json({ error: "Too many attempts. Please wait and try again." });
    return;
  }

  next();
};

const ensureDataFile = () => {
  const folder = path.dirname(config.dataFile);

  if (!fs.existsSync(folder)) {
    fs.mkdirSync(folder, { recursive: true });
  }

  if (!fs.existsSync(config.dataFile)) {
    fs.writeFileSync(config.dataFile, JSON.stringify(defaultSecurityStore(), null, 2));
  }
};

const defaultUserAuthStore = () => ({
  users: [],
  activityLogs: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString()
});

const ensureUserDataFile = () => {
  const folder = path.dirname(config.userDataFile);

  if (!fs.existsSync(folder)) {
    fs.mkdirSync(folder, { recursive: true });
  }

  if (!fs.existsSync(config.userDataFile)) {
    fs.writeFileSync(config.userDataFile, JSON.stringify(defaultUserAuthStore(), null, 2));
  }
};

const readUserAuthStore = () => {
  ensureUserDataFile();

  try {
    const raw = fs.readFileSync(config.userDataFile, "utf8");
    const data = JSON.parse(raw);

    return {
      ...defaultUserAuthStore(),
      ...data,
      users: Array.isArray(data?.users) ? data.users : [],
      activityLogs: Array.isArray(data?.activityLogs) ? data.activityLogs : []
    };
  } catch (error) {
    return defaultUserAuthStore();
  }
};

const writeUserAuthStore = (nextStore) => {
  ensureUserDataFile();

  const store = {
    ...defaultUserAuthStore(),
    ...nextStore,
    users: Array.isArray(nextStore?.users) ? nextStore.users : [],
    activityLogs: Array.isArray(nextStore?.activityLogs) ? nextStore.activityLogs : [],
    updatedAt: new Date().toISOString()
  };

  fs.writeFileSync(config.userDataFile, JSON.stringify(store, null, 2));
  return store;
};

const readSecurityStore = () => {
  ensureDataFile();

  try {
    const raw = fs.readFileSync(config.dataFile, "utf8");
    const data = JSON.parse(raw);

    return {
      ...defaultSecurityStore(),
      ...data,
      otpPreferences: {
        ...defaultSecurityStore().otpPreferences,
        ...(data?.otpPreferences || {})
      }
    };
  } catch (error) {
    return defaultSecurityStore();
  }
};

const writeSecurityStore = (nextStore) => {
  ensureDataFile();

  const store = {
    ...defaultSecurityStore(),
    ...nextStore,
    otpPreferences: {
      ...defaultSecurityStore().otpPreferences,
      ...(nextStore?.otpPreferences || {})
    },
    updatedAt: new Date().toISOString()
  };

  fs.writeFileSync(config.dataFile, JSON.stringify(store, null, 2));
  return store;
};

const hashAdminCredential = async (value) => bcrypt.hash(String(value || ""), 12);

const verifyAdminCredentialHash = async (value, hash) => {
  if (!value || !hash) {
    return false;
  }

  return bcrypt.compare(String(value), String(hash));
};

const normalizeAuthMethod = (value) =>
  String(value || "").trim().toLowerCase() === "pin" ? "pin" : "password";

const migrateAdminSecurityStore = async () => {
  const store = readSecurityStore();
  let changed = false;
  const nextStore = { ...store };

  if (!nextStore.passwordHash && String(nextStore.password || "").trim()) {
    nextStore.passwordHash = await hashAdminCredential(String(nextStore.password));
    nextStore.password = "";
    nextStore.passwordEnabled = true;
    changed = true;
  }

  if (!nextStore.pinHash && String(nextStore.pin || "").trim()) {
    nextStore.pinHash = await hashAdminCredential(String(nextStore.pin));
    nextStore.pin = "";
    nextStore.pinEnabled = true;
    changed = true;
  }

  if (!nextStore.passwordHash && process.env.ADMIN_INITIAL_PASSWORD) {
    nextStore.passwordHash = await hashAdminCredential(process.env.ADMIN_INITIAL_PASSWORD);
    nextStore.passwordEnabled = true;
    nextStore.activeAuthMethod = "password";
    changed = true;
  }

  if (!nextStore.passwordHash && nextStore.activeAuthMethod === "password" && nextStore.pinHash) {
    nextStore.activeAuthMethod = "pin";
    changed = true;
  }

  if (!nextStore.pinHash && nextStore.activeAuthMethod === "pin" && nextStore.passwordHash) {
    nextStore.activeAuthMethod = "password";
    changed = true;
  }

  if (changed) {
    return writeSecurityStore(nextStore);
  }

  return store;
};

const appendOtpLog = (message) => {
  try {
    const folder = path.dirname(config.otpLogFile);

    if (!fs.existsSync(folder)) {
      fs.mkdirSync(folder, { recursive: true });
    }

    fs.appendFileSync(config.otpLogFile, `${new Date().toISOString()} ${message}\n`);
  } catch (error) {
    console.error(error);
  }
};

const normalizeEmail = (value) => String(value || "").trim().toLowerCase();
const isAuthorizedAdminEmail = (email) =>
  config.ownerEmails.includes(normalizeEmail(email));

const verifyFirebaseAdminRequest = async (req) => {
  const token = getBearerToken(req);

  if (!token) {
    return null;
  }

  const decodedToken = await decodeFirebaseIdToken(token);
  const email = normalizeEmail(decodedToken.email);
  const admin =
    isAuthorizedAdminEmail(email) ||
    decodedToken.admin === true ||
    decodedToken.role === "admin";

  return {
    admin,
    email,
    decodedToken
  };
};

const requireVerifiedAdmin = async (req, res, next) => {
  try {
    const verified = await verifyFirebaseAdminRequest(req);

    if (!verified?.admin) {
      res.status(403).json({ admin: false });
      return;
    }

    req.admin = verified;
    next();
  } catch (error) {
    console.error("Firebase admin verification failed:", error.message);
    res.status(401).json({ admin: false });
  }
};

const maskEmail = (email) => {
  const normalized = normalizeEmail(email);

  if (!normalized.includes("@")) {
    return "";
  }

  const [local, domain] = normalized.split("@");
  const visibleLocal = local.slice(0, 2);
  const hiddenLocal = "*".repeat(Math.max(1, local.length - visibleLocal.length));

  return `${visibleLocal}${hiddenLocal}@${domain}`;
};

const maskPhone = (phone) => {
  const digits = String(phone || "").replace(/\D/g, "");

  if (!digits) {
    return "";
  }

  return `${"*".repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
};

const getAvailableContactMethods = () => ({
  email: Boolean(config.ownerEmail),
  sms: Boolean(config.ownerPhone)
});

const getEnabledOtpMethods = (store) => {
  const available = getAvailableContactMethods();

  return ["email", "sms"].filter(
    (method) => Boolean(store?.otpPreferences?.[method]) && available[method]
  );
};

const buildSecurityStatus = (store) => {
  const availableContactMethods = getAvailableContactMethods();
  const passwordConfigured = Boolean(String(store.passwordHash || store.password || "").trim());
  const pinConfigured = Boolean(String(store.pinHash || store.pin || "").trim());
  const passwordEnabled = passwordConfigured && store.passwordEnabled !== false;
  const pinEnabled = pinConfigured && Boolean(store.pinEnabled);
  const activeAuthMethod =
    store.activeAuthMethod === "pin" && pinEnabled ? "pin" : "password";

  return {
    needsSetup: !passwordConfigured && !pinConfigured,
    passwordConfigured,
    pinConfigured,
    passwordEnabled,
    pinEnabled,
    activeAuthMethod,
    availableAuthMethods: [
      ...(passwordEnabled ? ["password"] : []),
      ...(pinEnabled ? ["pin"] : [])
    ],
    otpPreferences: {
      email: store?.otpPreferences?.email !== false,
      sms: Boolean(store?.otpPreferences?.sms)
    },
    availableContactMethods,
    deliveryReady: availableContactMethods,
    contact: {
      emailMasked: maskEmail(config.ownerEmail),
      phoneMasked: maskPhone(config.ownerPhone)
    }
  };
};

const createId = (prefix) =>
  `${prefix}-${crypto.randomBytes(6).toString("hex")}-${Date.now().toString(36)}`;

const createOtp = () => {
  const max = 10 ** config.otpLength;
  const min = 10 ** (config.otpLength - 1);
  return String(Math.floor(min + Math.random() * (max - min)));
};

const cleanupMemory = () => {
  const now = Date.now();

  for (const [token, session] of sessions.entries()) {
    if (session.expiresAt <= now) {
      sessions.delete(token);
    }
  }

  for (const [challengeId, challenge] of challenges.entries()) {
    if (challenge.expiresAt <= now) {
      challenges.delete(challengeId);
    }
  }

  for (const [token, session] of userSessions.entries()) {
    if (session.expiresAt <= now) {
      userSessions.delete(token);
    }
  }
};

const getBearerToken = (req) => {
  const header = String(req.headers.authorization || "").trim();

  if (!header.toLowerCase().startsWith("bearer ")) {
    return "";
  }

  return header.slice(7).trim();
};

const requireAdminSession = (req, res) => {
  if (req.admin?.admin) {
    return {
      token: getBearerToken(req),
      session: {
        email: req.admin.email
      }
    };
  }

  cleanupMemory();

  const token = getBearerToken(req);
  const session = sessions.get(token);

  if (!token || !session || session.expiresAt <= Date.now()) {
    if (token) {
      sessions.delete(token);
    }

    res.status(401).json({ error: "Admin session expired. Log in again." });
    return null;
  }

  return {
    token,
    session
  };
};

const hashPassword = (password, salt = crypto.randomBytes(16).toString("hex")) => {
  const hash = crypto.scryptSync(String(password || ""), salt, 64).toString("hex");
  return { salt, hash };
};

const verifyPassword = (password, salt, expectedHash) => {
  if (!salt || !expectedHash) {
    return false;
  }

  const computed = crypto.scryptSync(String(password || ""), salt, 64).toString("hex");
  const expectedBuffer = Buffer.from(String(expectedHash), "hex");
  const computedBuffer = Buffer.from(computed, "hex");

  if (expectedBuffer.length !== computedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, computedBuffer);
};

const createUserSession = (email) => {
  const token = createId("user-session");

  userSessions.set(token, {
    email: normalizeEmail(email),
    createdAt: Date.now(),
    expiresAt: Date.now() + config.userSessionTtlMs
  });

  return token;
};

const requireUserSession = (req, res) => {
  cleanupMemory();

  const token = getBearerToken(req);
  const session = userSessions.get(token);

  if (!token || !session || session.expiresAt <= Date.now()) {
    if (token) {
      userSessions.delete(token);
    }

    res.status(401).json({ error: "User session expired. Log in again." });
    return null;
  }

  return {
    token,
    session
  };
};

const sanitizeUserForClient = (user) => ({
  id: user.id,
  name: user.name,
  email: normalizeEmail(user.email),
  role: user.role || (isAuthorizedAdminEmail(user.email) ? "admin" : "customer"),
  status: user.status || "active",
  photo: "",
  joinedAt: Number(user.joinedAt || Date.now()),
  lastLoginAt: Number(user.lastLoginAt || Date.now()),
  auraPoints: Number(user.auraPoints || 0)
});

const addActivityLog = (store, { email, action, ip }) => {
  const nextLogs = [
    {
      id: createId("log"),
      email: normalizeEmail(email),
      action: String(action || "").trim() || "unknown",
      ip: String(ip || "").trim(),
      createdAt: Date.now(),
      createdAtLabel: new Date().toLocaleString("en-IN")
    },
    ...(Array.isArray(store.activityLogs) ? store.activityLogs : [])
  ].slice(0, 5000);

  return {
    ...store,
    activityLogs: nextLogs
  };
};

const sendSmsViaTwilio = (message) =>
  new Promise((resolve, reject) => {
    const { accountSid, authToken, from } = config.twilio;

    if (!accountSid || !authToken || !from || !config.ownerPhone) {
      resolve(false);
      return;
    }

    const body = new URLSearchParams({
      To: config.ownerPhone,
      From: from,
      Body: message
    }).toString();

    const request = https.request(
      {
        hostname: "api.twilio.com",
        path: `/2010-04-01/Accounts/${accountSid}/Messages.json`,
        method: "POST",
        auth: `${accountSid}:${authToken}`,
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "Content-Length": Buffer.byteLength(body)
        }
      },
      (response) => {
        let data = "";
        response.on("data", (chunk) => {
          data += chunk;
        });
        response.on("end", () => {
          if (response.statusCode && response.statusCode >= 200 && response.statusCode < 300) {
            resolve(true);
            return;
          }

          reject(new Error(`Unable to send SMS OTP. ${data || "Twilio request failed."}`));
        });
      }
    );

    request.on("error", reject);
    request.write(body);
    request.end();
  });

const postJsonToExternalUrl = (targetUrl, payload, { timeoutMs = 25_000 } = {}) =>
  new Promise((resolve, reject) => {
    let parsedUrl;

    try {
      parsedUrl = new URL(targetUrl);
    } catch (error) {
      reject(new Error(`Invalid URL: ${error.message}`));
      return;
    }

    const body = JSON.stringify(payload || {});

    const request = https.request(
      {
        protocol: parsedUrl.protocol,
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || (parsedUrl.protocol === "https:" ? 443 : 80),
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body)
        },
        timeout: timeoutMs
      },
      (response) => {
        let data = "";
        response.on("data", (chunk) => {
          data += chunk;
        });
        response.on("end", () => {
          const statusCode = Number(response.statusCode || 0);
          let parsedBody = null;

          if (data) {
            try {
              parsedBody = JSON.parse(data);
            } catch (_error) {
              parsedBody = data;
            }
          }

          if (statusCode >= 200 && statusCode < 300) {
            resolve({ success: true, statusCode, body: parsedBody });
            return;
          }

          resolve({ success: false, statusCode, body: parsedBody });
        });
      }
    );

    request.on("timeout", () => {
      request.destroy(new Error("Request timeout"));
    });
    request.on("error", reject);
    request.write(body);
    request.end();
  });

const isLikelyGoogleSmtpHost = (host) => /(^|\.)googlemail\.com$|(^|\.)gmail\.com$/i.test(String(host || "").trim());

const gmailSmtpHint =
  'Gmail/Google Workspace often rejects normal account passwords here. Enable 2-Step Verification on the Google account used for SMTP_USER, create an App password at https://myaccount.google.com/apppasswords and set SMTP_PASS to that 16-character value (spaces optional). SMTP_USER must match that Google account exactly; SMTP_FROM should normally be that same email. Use SMTP_HOST=smtp.gmail.com with SMTP_PORT=587 and SMTP_SECURE=false unless you intentionally use TLS on port 465.';

const formatSmtpFailureHint = (err) => {
  const blob = `${err.code || ""} ${err.responseCode || ""} ${err.response || ""} ${err.message || ""}`.trim();

  if (/535|\bBADCREDENTIALS\b|INVALID LOGIN|authentication failed|Username and Password not accepted/i.test(blob)) {
    return gmailSmtpHint;
  }

  if (/socket|timed out|ECONNREFUSED|EAI_|certificate|SELF_SIGNED/i.test(blob)) {
    return "Check SMTP_HOST and SMTP_PORT, firewall/network access, and that SMTP_SECURE matches your provider (typically false on port 587, true only on port 465).";
  }

  return "Verify SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, and SMTP_FROM in the server .env file, restart the backend, and try again.";
};

const sendEmailViaSmtp = async (
  subject,
  text,
  toEmail = config.ownerEmail,
  { html } = {}
) => {
  const raw = config.smtp;
  let host = String(raw.host || "").trim();
  const port = Number(raw.port || 587);
  const secure = port === 465 ? true : raw.secure;
  const user = String(raw.user || "").trim();
  const pass = String(raw.pass || "").trim();
  const fromConfigured = String(raw.from || "").trim();
  const from = fromConfigured || user;
  const userLower = normalizeEmail(user);
  const ownerLower = normalizeEmail(toEmail || config.ownerEmail);

  if ((user && !pass) || (!user && pass)) {
    return {
      success: false,
      hint:
        "SMTP authentication is incomplete: set both SMTP_USER and SMTP_PASS together (both empty only for relays that allow unauthenticated SMTP), then restart the server."
    };
  }

  const ownerLooksGmail = ownerLower.includes("@gmail.com") || ownerLower.includes("@googlemail.com");
  const userLooksGmail = userLower.includes("@gmail.com") || userLower.includes("@googlemail.com");

  if (!host && (userLooksGmail || ownerLooksGmail)) {
    host = "smtp.gmail.com";
  }

  if (!host || !from || !toEmail) {
    return {
      success: false,
      hint: `Set SMTP_HOST (for Gmail use smtp.gmail.com), SMTP_USER, SMTP_PASS, SMTP_FROM or matching SMTP_USER, and ADMIN_OWNER_EMAIL in the server .env. ${gmailSmtpHint}`
    };
  }

  try {
    const transportConfig = {
      host,
      port,
      secure,
      connectionTimeout: 25_000,
      socketTimeout: 25_000,
      ...(user && pass ? { auth: { user, pass } } : {}),
      ...(isLikelyGoogleSmtpHost(host) && port === 587 && !secure
        ? { requireTLS: true, tls: { minVersion: "TLSv1.2" } }
        : {})
    };

    const gmailHost = isLikelyGoogleSmtpHost(host);
    const mailOptions = {
      // Gmail rejects many From addresses that don't match the authenticated account.
      from: gmailHost && user && normalizeEmail(from) !== userLower ? user : from,
      to: toEmail,
      replyTo: user || undefined,
      subject,
      text,
      ...(html ? { html } : {})
    };

    try {
      const transport = nodemailer.createTransport(transportConfig);
      await transport.sendMail(mailOptions);
    } catch (primaryError) {
      if (!gmailHost || !user || !pass) {
        throw primaryError;
      }

      const gmailFallbackTransport = nodemailer.createTransport({
        service: "gmail",
        auth: { user, pass },
        secure: true,
        connectionTimeout: 25_000,
        socketTimeout: 25_000
      });

      await gmailFallbackTransport.sendMail({
        ...mailOptions,
        from: user
      });
    }

    return { success: true };
  } catch (error) {
    const hint = formatSmtpFailureHint(error);

    appendOtpLog(`[SMTP][FAILED] ${error.message || error}`);

    return {
      success: false,
      error: error.message || String(error),
      hint
    };
  }
};

const xmlEscape = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const stripHtml = (value) => String(value ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

const slugify = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");

const buildProductSlug = (product) => {
  const explicitSlug = slugify(product?.seo?.slug || product?.slug || "");

  if (explicitSlug) {
    return explicitSlug;
  }

  const baseSlug = slugify(product?.name || product?.category || "product");
  const productIdSuffix = String(product?.id || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "");

  return baseSlug || productIdSuffix || `product-${Date.now()}`;
};

const buildProductPath = (product) => {
  const params = new URLSearchParams({ product: String(product?.id || "").trim() });
  return `/?${params.toString()}`;
};

const buildProductUrl = (product) => `${STORE_BASE_URL}${buildProductPath(product)}`;

const normalizeMerchantAvailability = (value, stock = 0) => {
  const normalizedValue = String(value || "").trim().toLowerCase();

  if (normalizedValue === "coming-soon") {
    return "preorder";
  }

  if (normalizedValue === "out-of-stock") {
    return "out of stock";
  }

  return Number(stock) > 0 ? "in stock" : "out of stock";
};

const normalizeMerchantCondition = (value) => {
  const normalizedValue = String(value || "").trim().toLowerCase();
  return normalizedValue === "used" || normalizedValue === "refurbished"
    ? normalizedValue
    : "new";
};

const formatMerchantPrice = (value) => `${(Number(value) || 0).toFixed(2)} INR`;

const dedupeList = (values, limit = 50) =>
  [...new Set((Array.isArray(values) ? values : []).map((entry) => String(entry || "").trim()).filter(Boolean))]
    .slice(0, limit);

const trimSentence = (value, maxLength = 160) => {
  const cleaned = stripHtml(value).replace(/\s+/g, " ").trim();

  if (cleaned.length <= maxLength) {
    return cleaned;
  }

  const shortened = cleaned.slice(0, Math.max(0, maxLength - 1)).replace(/\s+\S*$/, "");
  return `${shortened}.`;
};

const inferProductThemes = (product) => {
  const source = `${product?.name || ""} ${product?.category || ""} ${product?.description || ""} ${product?.badge || ""}`.toLowerCase();
  const themes = [];

  if (/\bhanuman|bajrang|ram|krishna|mahadev|shiv|narsimha|narasimha|radha|hindu|spiritual|devotional\b/.test(source)) {
    themes.push("spiritual", "hindu fashion");
  }

  if (/\banime|manga|otaku\b/.test(source)) {
    themes.push("anime");
  }

  if (/\bover.?sized|streetwear|urban|drop|graphic\b/.test(source)) {
    themes.push("streetwear", "oversized");
  }

  if (!themes.includes("streetwear")) {
    themes.push("streetwear");
  }

  return dedupeList(themes, 8);
};

const buildKeywordCandidates = (product) => {
  const name = String(product?.name || "").trim();
  const category = String(product?.category || "").trim();
  const description = stripHtml(product?.description || "");
  const themes = inferProductThemes(product);
  const lowerName = name.toLowerCase();
  const spiritualMatch = lowerName.match(/hanuman|bajrangbali|krishna|mahadev|shiv|narsimha|narasimha|shree ram|ram|radha/);
  const hero = spiritualMatch ? spiritualMatch[0].replace(/\b\w/g, (letter) => letter.toUpperCase()) : category || "Streetwear";
  const fashionBase = name.replace(/\btee\b/gi, "t-shirt").replace(/\s+/g, " ").trim();
  const pool = [
    fashionBase,
    `${hero} tshirt`,
    `${hero} oversized tshirt`,
    `${hero} oversized tee india`,
    `${hero} streetwear`,
    `${hero} graphic tee`,
    "oversized tshirt india",
    "premium oversized tshirt",
    "spiritual streetwear",
    "hindu fashion",
    "streetwear india",
    "anime streetwear india",
    "graphic oversized tee",
    category ? `${category} oversized tshirt` : "",
    themes.includes("anime") ? `${hero} anime tee` : "",
    themes.includes("spiritual") ? `spiritual oversized tshirt` : "",
    themes.includes("streetwear") ? `${hero} streetwear india` : "",
    description.includes("premium") ? "premium streetwear india" : ""
  ];

  return dedupeList(pool, 16);
};

const buildFallbackSeo = (product) => {
  const name = String(product?.name || "").trim();
  const brandName = String(product?.brand || DEFAULT_BRAND_NAME).trim() || DEFAULT_BRAND_NAME;
  const category = String(product?.category || "Streetwear").trim();
  const slug = buildProductSlug(product);
  const canonicalUrl = buildProductUrl(product);
  const keywords = buildKeywordCandidates(product);
  const tags = dedupeList([
    category,
    ...inferProductThemes(product),
    ...keywords.slice(0, 6)
  ], 12);
  const imageAltText = `${name} by ${brandName} - ${category} streetwear`;
  const titleTheme = inferProductThemes(product).includes("spiritual")
    ? "Spiritual Streetwear"
    : inferProductThemes(product).includes("anime")
      ? "Anime Streetwear"
      : "Premium Streetwear";
  const seoTitle = `${name} | ${titleTheme} | ${brandName}`.slice(0, 68);
  const metaDescription = trimSentence(
    product?.description ||
      `Shop ${name} from ${brandName}. Premium ${category.toLowerCase()} streetwear inspired by Indian fashion trends.`,
    158
  );
  const imageUrl = getProductImages(product)[0] || "";
  const availability = normalizeMerchantAvailability(product?.availability, product?.stock);
  const schema = {
    "@context": "https://schema.org",
    "@type": "Product",
    name,
    description: metaDescription,
    sku: String(product?.id || "").trim(),
    url: canonicalUrl,
    image: getProductImages(product),
    brand: {
      "@type": "Brand",
      name: brandName
    },
    keywords: keywords.join(", "),
    itemCondition: "https://schema.org/NewCondition",
    offers: {
      "@type": "Offer",
      priceCurrency: "INR",
      price: (Number(product?.price) || 0).toFixed(2),
      availability:
        availability === "in stock"
          ? "https://schema.org/InStock"
          : availability === "preorder"
            ? "https://schema.org/PreOrder"
            : "https://schema.org/OutOfStock",
      url: canonicalUrl,
      itemCondition: "https://schema.org/NewCondition"
    }
  };

  return {
    slug,
    title: seoTitle,
    metaDescription,
    keywords,
    trendingTags: dedupeList([...keywords.slice(0, 8), "indian streetwear", "fashion trends india"], 12),
    productTags: tags,
    imageAltText,
    imageAltTexts: getProductImages(product).map((_, index) =>
      index === 0 ? imageAltText : `${name} view ${index + 1} - ${category} streetwear`
    ),
    canonicalUrl,
    heading: name,
    openGraph: {
      title: seoTitle,
      description: metaDescription,
      url: canonicalUrl,
      image: imageUrl,
      type: "product"
    },
    twitter: {
      card: "summary_large_image",
      title: seoTitle,
      description: metaDescription,
      image: imageUrl
    },
    schema,
    jsonLd: schema,
    generatedAt: new Date().toISOString(),
    source: config.openai.apiKey ? "ai-fallback" : "rules"
  };
};

const tryParseJson = (value) => {
  try {
    return JSON.parse(String(value || "").trim());
  } catch (_error) {
    const cleaned = String(value || "").trim().replace(/^```json\s*|\s*```$/g, "");
    return JSON.parse(cleaned);
  }
};

const generateSeoWithOpenAI = async (product) => {
  if (!config.openai.apiKey) {
    return null;
  }

  const promptPayload = {
    name: String(product?.name || "").trim(),
    category: String(product?.category || "").trim(),
    description: stripHtml(product?.description || ""),
    badge: String(product?.badge || "").trim(),
    price: Number(product?.price) || 0,
    availability: normalizeMerchantAvailability(product?.availability, product?.stock),
    brand: String(product?.brand || DEFAULT_BRAND_NAME).trim() || DEFAULT_BRAND_NAME,
    themes: inferProductThemes(product)
  };

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.openai.apiKey}`
    },
    body: JSON.stringify({
      model: config.openai.model,
      temperature: 0.3,
      response_format: {
        type: "json_object"
      },
      messages: [
        {
          role: "system",
          content:
            "You generate ecommerce SEO for Indian fashion and streetwear products. Return valid JSON only. Focus on high-intent Google search phrases, product discovery, Merchant Center compatibility, and concise ecommerce SEO. Avoid keyword stuffing. Use only data inferable from the product."
        },
        {
          role: "user",
          content: `Generate SEO JSON for this product:\n${JSON.stringify(promptPayload)}\n\nReturn keys: slug, title, metaDescription, keywords, trendingTags, productTags, imageAltText, imageAltTexts, heading, openGraph, twitter. keywords/trendingTags/productTags/imageAltTexts must be arrays. slug must be URL-safe lowercase hyphenated. Keep title under 68 characters and metaDescription under 160 characters.`
        }
      ]
    })
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`OpenAI SEO generation failed (${response.status}): ${errorText}`);
  }

  const payload = await response.json();
  const text = payload?.choices?.[0]?.message?.content || "{}";
  return tryParseJson(text);
};

const normalizeSeoPayload = (product, seoInput) => {
  const fallback = buildFallbackSeo(product);
  const merged = {
    ...fallback,
    ...(seoInput && typeof seoInput === "object" ? seoInput : {})
  };
  const slug = slugify(merged.slug) || fallback.slug;
  const canonicalUrl = buildProductUrl(product);
  const imageUrl = getProductImages(product)[0] || "";
  const keywords = dedupeList(merged.keywords || fallback.keywords, 16);
  const trendingTags = dedupeList(merged.trendingTags || fallback.trendingTags, 14);
  const productTags = dedupeList(merged.productTags || fallback.productTags, 14);
  const imageAltTexts = dedupeList(
    Array.isArray(merged.imageAltTexts) && merged.imageAltTexts.length > 0
      ? merged.imageAltTexts
      : fallback.imageAltTexts,
    10
  );
  const title = String(merged.title || fallback.title).trim().slice(0, 68);
  const metaDescription = trimSentence(merged.metaDescription || fallback.metaDescription, 158);
  const schema = {
    ...(fallback.schema || {}),
    ...((merged.schema && typeof merged.schema === "object" ? merged.schema : {}) || {}),
    name: String(product?.name || "").trim(),
    description: metaDescription,
    url: canonicalUrl,
    image: getProductImages(product),
    keywords: keywords.join(", ")
  };

  schema.brand = {
    "@type": "Brand",
    name: String(product?.brand || DEFAULT_BRAND_NAME).trim() || DEFAULT_BRAND_NAME
  };

  schema.offers = {
    ...((fallback.schema && fallback.schema.offers) || {}),
    ...((schema.offers && typeof schema.offers === "object" ? schema.offers : {}) || {}),
    url: canonicalUrl
  };

  return {
    slug,
    title,
    metaDescription,
    keywords,
    trendingTags,
    productTags,
    imageAltText: String(merged.imageAltText || imageAltTexts[0] || fallback.imageAltText).trim(),
    imageAltTexts,
    canonicalUrl,
    heading: String(merged.heading || product?.name || fallback.heading).trim(),
    openGraph: {
      ...fallback.openGraph,
      ...((merged.openGraph && typeof merged.openGraph === "object" ? merged.openGraph : {}) || {}),
      title,
      description: metaDescription,
      url: canonicalUrl,
      image: String(merged?.openGraph?.image || imageUrl || fallback.openGraph.image || "").trim(),
      type: "product"
    },
    twitter: {
      ...fallback.twitter,
      ...((merged.twitter && typeof merged.twitter === "object" ? merged.twitter : {}) || {}),
      title,
      description: metaDescription,
      image: String(merged?.twitter?.image || imageUrl || fallback.twitter.image || "").trim(),
      card: "summary_large_image"
    },
    schema,
    jsonLd: schema,
    generatedAt: new Date().toISOString(),
    source: merged.source || (config.openai.apiKey ? "ai" : "rules")
  };
};

const getProductImages = (product) => {
  const explicitImages = Array.isArray(product?.mediaImages)
    ? product.mediaImages
    : [];
  const fallbackImage = product?.imageData ? [product.imageData] : [];

  return [...explicitImages, ...fallbackImage]
    .map((entry) => String(entry || "").trim())
    .filter(Boolean)
    .filter((entry, index, array) => array.indexOf(entry) === index);
};

const normalizeStoreProducts = (products) =>
  (Array.isArray(products) ? products : [])
    .map((product) => {
      const images = getProductImages(product);
      const price = Math.max(
        0,
        (Number(product?.price) || 0) -
          Math.round(((Number(product?.price) || 0) * (Number(product?.discount) || 0)) / 100)
      );

      return {
        id: String(product?.id || "").trim(),
        title: String(product?.seo?.title || product?.name || "").trim(),
        description: stripHtml(product?.seo?.metaDescription || product?.description || ""),
        price,
        availability: normalizeMerchantAvailability(product?.availability, product?.stock),
        slug: buildProductSlug(product),
        link: buildProductUrl(product),
        imageLink: images[0] || "",
        brand: String(product?.brand || "").trim(),
        condition: normalizeMerchantCondition(product?.condition),
        createdAt: Number(product?.createdAt) || 0,
        updatedAt: Number(product?.updatedAt || product?.createdAt) || 0
      };
    })
    .filter((product) => product.id && product.title && product.link && product.imageLink);

const loadPublicStoreSnapshot = async () => {
  try {
    const appInstance = initializeFirebaseAdmin();
    const database = firebaseAdmin.firestore(appInstance);
    const snapshot = await database
      .collection(PUBLIC_STORE_COLLECTION)
      .doc(PUBLIC_STORE_DOCUMENT)
      .get();

    if (!snapshot.exists) {
      return null;
    }

    const data = snapshot.data();
    console.info("Loaded public store snapshot via Firebase Admin SDK.");
    return data && typeof data === "object" ? data : null;
  } catch (error) {
    console.warn("Falling back to Firestore REST for public store snapshot:", error?.message || error);
    const snapshot = await loadPublicStoreSnapshotFromFirestoreRest();
    console.info("Loaded public store snapshot via Firestore REST fallback.");
    return snapshot;
  }
};

const buildMerchantFeedXml = ({ products, settings }) => {
  const brandName = String(settings?.websiteName || "").trim() || DEFAULT_BRAND_NAME;
  const feedProducts = normalizeStoreProducts(products)
    .sort((left, right) => Number(right.createdAt || 0) - Number(left.createdAt || 0));

  const items = feedProducts
    .map(
      (product) => `    <item>
      <g:id>${xmlEscape(product.id)}</g:id>
      <title>${xmlEscape(product.title)}</title>
      <description>${xmlEscape(product.description)}</description>
      <link>${xmlEscape(product.link)}</link>
      <g:image_link>${xmlEscape(product.imageLink)}</g:image_link>
      <g:availability>${xmlEscape(product.availability)}</g:availability>
      <g:price>${xmlEscape(formatMerchantPrice(product.price))}</g:price>
      <g:brand>${xmlEscape(product.brand || brandName)}</g:brand>
      <g:condition>${xmlEscape(product.condition)}</g:condition>
      <g:excluded_destination>Local_inventory_ads</g:excluded_destination>
      <g:excluded_destination>Free_local_listings</g:excluded_destination>
    </item>`
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>${xmlEscape(brandName)}</title>
    <link>${xmlEscape(STORE_BASE_URL)}</link>
    <description>${xmlEscape(`${brandName} product feed for Google Merchant Center`)}</description>
${items}
  </channel>
</rss>`;
};

const buildSitemapXml = ({ products }) => {
  const now = new Date().toISOString();
  const urls = [
    {
      loc: `${STORE_BASE_URL}/`,
      changefreq: "daily",
      priority: "1.0",
      lastmod: now
    },
    ...normalizeStoreProducts(products).map((product) => ({
      loc: product.link,
      changefreq: "daily",
      priority: "0.8",
      lastmod: new Date(product.updatedAt || product.createdAt || Date.now()).toISOString()
    }))
  ];

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (entry) => `  <url>
    <loc>${xmlEscape(entry.loc)}</loc>
    <lastmod>${xmlEscape(entry.lastmod)}</lastmod>
    <changefreq>${xmlEscape(entry.changefreq)}</changefreq>
    <priority>${xmlEscape(entry.priority)}</priority>
  </url>`
  )
  .join("\n")}
</urlset>`;
};

const formatCurrencyInr = (value) =>
  `Rs. ${Number(value || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  })}`;

const escapeHtml = (value) =>
  String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const buildInvoiceEmail = (order) => {
  const safeOrder = order && typeof order === "object" ? order : {};
  const items = Array.isArray(safeOrder.items) ? safeOrder.items : [];
  const customer = safeOrder.customer && typeof safeOrder.customer === "object" ? safeOrder.customer : {};
  const customerName = String(customer.name || "Customer").trim() || "Customer";
  const orderId = String(safeOrder.id || "").trim() || "N/A";
  const dateLabel =
    String(safeOrder.dateLabel || "").trim() || new Date().toLocaleString("en-IN");
  const paymentMethod = String(safeOrder.paymentMethod || "").trim() || "N/A";
  const status = String(safeOrder.status || "").trim() || "Placed";
  const shippingLines = [
    String(customer.address || "").trim(),
    [String(customer.city || "").trim(), String(customer.pincode || "").trim()].filter(Boolean).join(" - "),
    String(customer.landmark || "").trim()
  ].filter(Boolean);
  const itemRows = items.map((item, index) => {
    const quantity = Math.max(1, Number(item?.quantity || 1));
    const unitPrice = Number(item?.price || 0);
    const lineTotal = unitPrice * quantity;
    const size = String(item?.selectedSize || item?.size || "").trim();
    const color = String(item?.selectedColor || item?.color || "").trim();
    const variants = [size, color].filter(Boolean).join(" | ");

    return {
      label: String(item?.name || `Item ${index + 1}`).trim() || `Item ${index + 1}`,
      variants,
      quantity,
      unitPrice,
      lineTotal
    };
  });

  const itemsText = itemRows.length
    ? itemRows
        .map(
          (item, index) =>
            `${index + 1}. ${item.label}${item.variants ? ` (${item.variants})` : ""} x${item.quantity} - ${formatCurrencyInr(item.lineTotal)}`
        )
        .join("\n")
    : "No line items available.";

  const itemsHtml = itemRows.length
    ? itemRows
        .map(
          (item) =>
            `<tr>
              <td style="padding:8px;border:1px solid #e5e5e5;">${escapeHtml(item.label)}${item.variants ? `<div style="color:#666;font-size:12px;margin-top:4px;">${escapeHtml(item.variants)}</div>` : ""}</td>
              <td style="padding:8px;border:1px solid #e5e5e5;text-align:center;">${item.quantity}</td>
              <td style="padding:8px;border:1px solid #e5e5e5;text-align:right;">${escapeHtml(formatCurrencyInr(item.unitPrice))}</td>
              <td style="padding:8px;border:1px solid #e5e5e5;text-align:right;">${escapeHtml(formatCurrencyInr(item.lineTotal))}</td>
            </tr>`
        )
        .join("")
    : `<tr><td colspan="4" style="padding:8px;border:1px solid #e5e5e5;">No line items available.</td></tr>`;

  const summaryLines = [
    `Subtotal: ${formatCurrencyInr(safeOrder.itemsSubtotal)}`,
    Number(safeOrder.codCharge || 0) > 0 ? `COD Charge: ${formatCurrencyInr(safeOrder.codCharge)}` : "",
    Number(safeOrder.auraPointsUsed || 0) > 0 ? `Wallet Used: ${formatCurrencyInr(safeOrder.auraPointsUsed)}` : "",
    `Total: ${formatCurrencyInr(safeOrder.total)}`,
    Number(safeOrder.remainingPayable || 0) > 0 ? `Amount Paid Online/On Delivery: ${formatCurrencyInr(safeOrder.remainingPayable)}` : ""
  ].filter(Boolean);

  const text = [
    `Hello ${customerName},`,
    "",
    `Thank you for shopping with ${config.appName}. Your order has been placed successfully.`,
    "",
    `Order ID: ${orderId}`,
    `Order Date: ${dateLabel}`,
    `Payment Method: ${paymentMethod}`,
    `Order Status: ${status}`,
    "",
    "Items:",
    itemsText,
    "",
    ...summaryLines,
    "",
    "Delivery Address:",
    shippingLines.length ? shippingLines.join("\n") : "Address not available.",
    "",
    `Phone: ${String(customer.phone || "").trim() || "N/A"}`,
    "",
    `Regards,`,
    `${config.appName} Team`
  ].join("\n");

  const html = `
    <div style="font-family:Arial,sans-serif;color:#111;line-height:1.5;">
      <h2 style="margin:0 0 12px;">${escapeHtml(config.appName)} Invoice</h2>
      <p style="margin:0 0 6px;">Hello ${escapeHtml(customerName)},</p>
      <p style="margin:0 0 16px;">Thank you for shopping with ${escapeHtml(config.appName)}. Your order has been placed successfully.</p>
      <table style="border-collapse:collapse;width:100%;margin-bottom:16px;">
        <tr><td style="padding:6px 0;"><strong>Order ID:</strong></td><td style="padding:6px 0;">${escapeHtml(orderId)}</td></tr>
        <tr><td style="padding:6px 0;"><strong>Order Date:</strong></td><td style="padding:6px 0;">${escapeHtml(dateLabel)}</td></tr>
        <tr><td style="padding:6px 0;"><strong>Payment Method:</strong></td><td style="padding:6px 0;">${escapeHtml(paymentMethod)}</td></tr>
        <tr><td style="padding:6px 0;"><strong>Status:</strong></td><td style="padding:6px 0;">${escapeHtml(status)}</td></tr>
      </table>
      <table style="border-collapse:collapse;width:100%;margin-bottom:16px;">
        <thead>
          <tr>
            <th style="padding:8px;border:1px solid #e5e5e5;text-align:left;background:#f7f7f7;">Item</th>
            <th style="padding:8px;border:1px solid #e5e5e5;text-align:center;background:#f7f7f7;">Qty</th>
            <th style="padding:8px;border:1px solid #e5e5e5;text-align:right;background:#f7f7f7;">Price</th>
            <th style="padding:8px;border:1px solid #e5e5e5;text-align:right;background:#f7f7f7;">Total</th>
          </tr>
        </thead>
        <tbody>${itemsHtml}</tbody>
      </table>
      <div style="margin-bottom:16px;">
        ${summaryLines.map((line) => `<div>${escapeHtml(line)}</div>`).join("")}
      </div>
      <div style="margin-bottom:16px;">
        <strong>Delivery Address:</strong>
        <div>${shippingLines.length ? shippingLines.map((line) => escapeHtml(line)).join("<br />") : "Address not available."}</div>
        <div>Phone: ${escapeHtml(String(customer.phone || "").trim() || "N/A")}</div>
      </div>
      <p style="margin:0;">Regards,<br />${escapeHtml(config.appName)} Team</p>
    </div>
  `;

  return {
    subject: `${config.appName} Invoice - ${orderId}`,
    text,
    html
  };
};

const sendInvoiceViaAppsScript = async (order, customerEmail) => {
  const webhookUrl = String(config.invoiceWebhook.url || "").trim();

  if (!webhookUrl) {
    return {
      success: false,
      hint:
        "APPS_SCRIPT_INVOICE_URL is not configured on the server. Add the Google Apps Script web app URL and restart the backend."
    };
  }

  try {
    const response = await postJsonToExternalUrl(
      webhookUrl,
      {
        secret: config.invoiceWebhook.secret,
        customerEmail,
        order,
        appName: config.appName
      },
      { timeoutMs: 25_000 }
    );

    if (!response.success) {
      return {
        success: false,
        error:
          typeof response.body === "string"
            ? response.body
            : response.body?.error || `Webhook responded with status ${response.statusCode}.`,
        hint:
          typeof response.body === "object" && response.body?.hint
            ? response.body.hint
            : "Google Apps Script invoice webhook returned an error. Check the deployed web app URL, secret, and Apps Script execution permissions."
      };
    }

    if (response.body && typeof response.body === "object" && response.body.success === false) {
      return {
        success: false,
        error: response.body.error || "Google Apps Script returned success=false.",
        hint:
          response.body.hint ||
          "Open Apps Script deployments/executions and verify the web app is deployed as 'Anyone' and runs as your Gmail account."
      };
    }

    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error.message || String(error),
      hint:
        "Unable to reach Google Apps Script webhook. Check APPS_SCRIPT_INVOICE_URL, web app deployment access, and Apps Script execution logs."
    };
  }
};

const deliverOtp = async (method, otp, toEmail = config.ownerEmail) => {
  const message = `${config.appName} admin OTP: ${otp}`;

  if (method === "email") {
    const smtpResult = await sendEmailViaSmtp("Admin OTP", message, toEmail);
    const delivered = smtpResult.success;

    let smtpDeliveryNote;

    if (!delivered) {
      const fallbackMessage = `[Admin OTP][EMAIL][${toEmail}] ${otp}`;
      console.info(fallbackMessage);
      appendOtpLog(fallbackMessage);

      smtpDeliveryNote = smtpResult.hint
        ? `${smtpResult.hint} The OTP was written to the server console and ${path.basename(config.otpLogFile)}.`
        : `Email sending failed.${smtpResult.error ? ` (${smtpResult.error})` : ""} The OTP was written to the server console and ${path.basename(config.otpLogFile)}.`;
    }

    return {
      contact: maskEmail(toEmail),
      ...(smtpDeliveryNote ? { smtpDeliveryNote } : {})
    };
  }

  if (method === "sms") {
    const delivered = await sendSmsViaTwilio(message);

    if (!delivered) {
      const fallbackMessage = `[Admin OTP][SMS][${config.ownerPhone}] ${otp}`;
      console.info(fallbackMessage);
      appendOtpLog(fallbackMessage);
    }

    return {
      contact: maskPhone(config.ownerPhone)
    };
  }

  throw new Error("Unsupported OTP method.");
};

const createSession = (email = config.ownerEmail) => {
  const token = createId("admin-session");

  sessions.set(token, {
    email: normalizeEmail(email) || config.ownerEmail,
    createdAt: Date.now(),
    expiresAt: Date.now() + config.sessionTtlMs
  });

  return token;
};

const ensureEnabledOtpMethod = (store, requestedPreferences) => {
  const available = getAvailableContactMethods();
  const preferences = {
    email: requestedPreferences?.email !== false,
    sms: Boolean(requestedPreferences?.sms)
  };

  const enabledMethods = ["email", "sms"].filter(
    (method) => preferences[method] && available[method]
  );

  if (enabledMethods.length === 0) {
    throw new Error("Configure at least one OTP delivery method.");
  }

  return preferences;
};

const getCredentialMethods = (store) => {
  const status = buildSecurityStatus(store);
  return status.availableAuthMethods;
};

const assertValidPassword = (password) => {
  if (!String(password || "").trim() || String(password).length < 8) {
    throw new Error("Password must be at least 8 characters.");
  }
};

const assertValidPin = (pin) => {
  if (!/^\d{4,8}$/.test(String(pin || ""))) {
    throw new Error("PIN must be 4 to 8 digits.");
  }
};

app.post("/api/admin-check", async (req, res) => {
  try {
    const verified = await verifyFirebaseAdminRequest(req);

    if (!verified) {
      res.status(401).json({ admin: false, error: "missing_token" });
      return;
    }

    if (!verified.admin) {
      res.status(403).json({ admin: false, error: "not_admin" });
      return;
    }

    res.json({ admin: true });
  } catch (error) {
    console.error("Admin check failed:", error.message);
    res.status(401).json({ admin: false, error: "verification_failed" });
  }
});

app.get("/auth-status", authRateLimiter({ max: 60 }), async (_req, res) => {
  const store = await migrateAdminSecurityStore();
  res.json(buildSecurityStatus(store));
});

app.post("/send-otp", authRateLimiter({ max: 8 }), async (req, res) => {
  cleanupMemory();

  const email = normalizeEmail(req.body?.email);

  if (!isAuthorizedAdminEmail(email)) {
    res.status(403).json({ error: "This email is not allowed for admin login." });
    return;
  }

  const store = await migrateAdminSecurityStore();
  const status = buildSecurityStatus(store);

  if (status.needsSetup) {
    res.status(400).json({ error: "Admin credentials are not configured yet." });
    return;
  }

  const otp = createOtp();
  const challengeId = createId("otp-login");

  challenges.set(challengeId, {
    id: challengeId,
    type: "otp-login",
    email,
    otp,
    otpVerified: false,
    otpUsed: false,
    createdAt: Date.now(),
    expiresAt: Date.now() + config.otpTtlMs
  });

  try {
    const delivery = await deliverOtp("email", otp, email);
    res.json({
      challengeId,
      expiresInSeconds: Math.floor(config.otpTtlMs / 1000),
      contact: delivery.contact,
      ...(delivery.smtpDeliveryNote ? { smtpDeliveryNote: delivery.smtpDeliveryNote } : {})
    });
  } catch (error) {
    challenges.delete(challengeId);
    res.status(500).json({ error: error.message || "Unable to send OTP." });
  }
});

app.post("/verify-otp", authRateLimiter({ max: 12 }), async (req, res) => {
  cleanupMemory();

  const challengeId = String(req.body?.challengeId || "").trim();
  const otp = String(req.body?.otp || "").trim();
  const challenge = challenges.get(challengeId);

  if (!challenge || challenge.type !== "otp-login" || challenge.expiresAt <= Date.now()) {
    challenges.delete(challengeId);
    res.status(400).json({ error: "OTP is invalid or expired." });
    return;
  }

  if (challenge.otpUsed || !challenge.otp || otp !== challenge.otp) {
    res.status(401).json({ error: "Incorrect OTP." });
    return;
  }

  challenge.otp = "";
  challenge.otpUsed = true;
  challenge.otpVerified = true;
  challenge.credentialExpiresAt = Date.now() + 5 * 60 * 1000;
  challenges.set(challengeId, challenge);

  const store = await migrateAdminSecurityStore();

  res.json({
    verified: true,
    challengeId,
    securityStatus: buildSecurityStatus(store)
  });
});

app.post("/verify-credential", authRateLimiter({ max: 15 }), async (req, res) => {
  cleanupMemory();

  const challengeId = String(req.body?.challengeId || "").trim();
  const method = normalizeAuthMethod(req.body?.method);
  const credential = String(req.body?.credential || "");
  const challenge = challenges.get(challengeId);
  const store = await migrateAdminSecurityStore();
  const status = buildSecurityStatus(store);

  if (!challenge || challenge.type !== "otp-login" || !challenge.otpVerified) {
    res.status(400).json({ error: "Verify OTP before entering password or PIN." });
    return;
  }

  if (challenge.credentialExpiresAt <= Date.now()) {
    challenges.delete(challengeId);
    res.status(400).json({ error: "Login challenge expired. Request a new OTP." });
    return;
  }

  if (!status.availableAuthMethods.includes(method)) {
    res.status(400).json({ error: `${method === "pin" ? "PIN" : "Password"} login is not enabled.` });
    return;
  }

  const expectedHash = method === "pin" ? store.pinHash : store.passwordHash;
  const matched = await verifyAdminCredentialHash(credential, expectedHash);

  if (!matched) {
    res.status(401).json({ error: `Incorrect ${method === "pin" ? "PIN" : "password"}.` });
    return;
  }

  const token = createSession(challenge.email);
  challenges.delete(challengeId);

  res.json({
    token,
    email: challenge.email,
    securityStatus: buildSecurityStatus(store)
  });
});

app.post("/set-password", authRateLimiter({ max: 20 }), async (req, res) => {
  const auth = requireAdminSession(req, res);

  if (!auth) {
    return;
  }

  try {
    const oldPassword = String(req.body?.oldPassword || "");
    const newPassword = String(req.body?.newPassword || "");
    const disable = Boolean(req.body?.disable);
    const store = await migrateAdminSecurityStore();

    if (store.passwordHash && !(await verifyAdminCredentialHash(oldPassword, store.passwordHash))) {
      res.status(401).json({ error: "Old password is incorrect." });
      return;
    }

    const nextStore = { ...store };

    if (disable) {
      if (!buildSecurityStatus(store).pinEnabled) {
        res.status(400).json({ error: "Enable PIN before disabling password." });
        return;
      }

      nextStore.passwordEnabled = false;
      if (nextStore.activeAuthMethod === "password") {
        nextStore.activeAuthMethod = "pin";
      }
    } else {
      assertValidPassword(newPassword);
      nextStore.passwordHash = await hashAdminCredential(newPassword);
      nextStore.password = "";
      nextStore.passwordEnabled = true;
      if (!buildSecurityStatus(store).pinEnabled) {
        nextStore.activeAuthMethod = "password";
      }
    }

    const saved = writeSecurityStore(nextStore);
    res.json({ securityStatus: buildSecurityStatus(saved) });
  } catch (error) {
    res.status(400).json({ error: error.message || "Unable to update password." });
  }
});

app.post("/set-pin", authRateLimiter({ max: 20 }), async (req, res) => {
  const auth = requireAdminSession(req, res);

  if (!auth) {
    return;
  }

  try {
    const oldPin = String(req.body?.oldPin || "");
    const newPin = String(req.body?.newPin || "");
    const disable = Boolean(req.body?.disable);
    const store = await migrateAdminSecurityStore();

    if (store.pinHash && !(await verifyAdminCredentialHash(oldPin, store.pinHash))) {
      res.status(401).json({ error: "Old PIN is incorrect." });
      return;
    }

    const nextStore = { ...store };

    if (disable) {
      if (!buildSecurityStatus(store).passwordEnabled) {
        res.status(400).json({ error: "Enable password before disabling PIN." });
        return;
      }

      nextStore.pinEnabled = false;
      if (nextStore.activeAuthMethod === "pin") {
        nextStore.activeAuthMethod = "password";
      }
    } else {
      assertValidPin(newPin);
      nextStore.pinHash = await hashAdminCredential(newPin);
      nextStore.pin = "";
      nextStore.pinEnabled = true;
    }

    const saved = writeSecurityStore(nextStore);
    res.json({ securityStatus: buildSecurityStatus(saved) });
  } catch (error) {
    res.status(400).json({ error: error.message || "Unable to update PIN." });
  }
});

app.post("/set-auth-method", authRateLimiter({ max: 20 }), async (req, res) => {
  const auth = requireAdminSession(req, res);

  if (!auth) {
    return;
  }

  try {
    const store = await migrateAdminSecurityStore();
    const nextStore = { ...store };
    const method = normalizeAuthMethod(req.body?.method || req.body?.activeMethod);
    const enabled = req.body?.enabled;

    if (typeof enabled === "boolean") {
      if (method === "password") {
        if (!nextStore.passwordHash && enabled) {
          throw new Error("Set a password before enabling password login.");
        }
        nextStore.passwordEnabled = enabled;
      } else {
        if (!nextStore.pinHash && enabled) {
          throw new Error("Set a PIN before enabling PIN login.");
        }
        nextStore.pinEnabled = enabled;
      }
    }

    const nextStatus = buildSecurityStatus(nextStore);

    if (nextStatus.availableAuthMethods.length === 0) {
      throw new Error("At least one login method must remain enabled.");
    }

    if (req.body?.activeMethod || req.body?.method) {
      if (!nextStatus.availableAuthMethods.includes(method)) {
        throw new Error(`Enable ${method === "pin" ? "PIN" : "password"} before making it active.`);
      }
      nextStore.activeAuthMethod = method;
    } else if (!nextStatus.availableAuthMethods.includes(nextStore.activeAuthMethod)) {
      nextStore.activeAuthMethod = nextStatus.availableAuthMethods[0];
    }

    const saved = writeSecurityStore(nextStore);
    res.json({ securityStatus: buildSecurityStatus(saved) });
  } catch (error) {
    res.status(400).json({ error: error.message || "Unable to update login method." });
  }
});

app.get("/api/admin/security/status", (_req, res) => {
  cleanupMemory();
  const store = readSecurityStore();
  res.json(buildSecurityStatus(store));
});

app.post("/api/admin/security/setup/request-otp", async (req, res) => {
  cleanupMemory();
  const store = readSecurityStore();
  const email = normalizeEmail(req.body?.email);
  const method = String(req.body?.method || "email").trim().toLowerCase();

  if (!buildSecurityStatus(store).needsSetup) {
    res.status(400).json({ error: "Admin security is already configured." });
    return;
  }

  if (!isAuthorizedAdminEmail(email)) {
    res.status(403).json({ error: "Only configured admin accounts can initialize admin security." });
    return;
  }

  if (!getAvailableContactMethods()[method]) {
    res.status(400).json({ error: "Selected OTP method is not available." });
    return;
  }

  const challengeId = createId("setup");
  const otp = createOtp();

  challenges.set(challengeId, {
    id: challengeId,
    type: "setup",
    email,
    otp,
    otpVerified: false,
    createdAt: Date.now(),
    expiresAt: Date.now() + config.otpTtlMs
  });

  try {
    const delivery = await deliverOtp(method, otp);
    res.json({
      challengeId,
      contact: delivery.contact,
      ...(delivery.smtpDeliveryNote ? { smtpDeliveryNote: delivery.smtpDeliveryNote } : {})
    });
  } catch (error) {
    challenges.delete(challengeId);
    res.status(500).json({ error: error.message || "Unable to send setup OTP." });
  }
});

app.post("/api/admin/security/setup/verify-otp", (req, res) => {
  cleanupMemory();
  const challengeId = String(req.body?.challengeId || "").trim();
  const otp = String(req.body?.otp || "").trim();
  const challenge = challenges.get(challengeId);

  if (!challenge || challenge.type !== "setup") {
    res.status(400).json({ error: "Setup challenge is invalid or expired." });
    return;
  }

  if (!otp || otp !== challenge.otp) {
    res.status(400).json({ error: "Incorrect OTP." });
    return;
  }

  challenge.otpVerified = true;
  challenge.otp = "";
  challenges.set(challengeId, challenge);
  res.json({ verified: true });
});

app.post("/api/admin/security/setup/complete", (req, res) => {
  cleanupMemory();
  const challengeId = String(req.body?.challengeId || "").trim();
  const password = String(req.body?.password || "").trim();
  const pin = String(req.body?.pin || "").trim();
  const challenge = challenges.get(challengeId);

  if (!challenge || challenge.type !== "setup" || !challenge.otpVerified) {
    res.status(400).json({ error: "Verify the setup OTP before saving admin security." });
    return;
  }

  if (!password && !pin) {
    res.status(400).json({ error: "Set at least one admin sign-in method." });
    return;
  }

  try {
    const store = writeSecurityStore({
      ...readSecurityStore(),
      password,
      pin,
      otpPreferences: ensureEnabledOtpMethod(readSecurityStore(), {
        email: req.body?.enableEmailOtp,
        sms: req.body?.enableSmsOtp
      })
    });
    const token = createSession(challenge.email);

    challenges.delete(challengeId);

    res.json({
      token,
      securityStatus: buildSecurityStatus(store)
    });
  } catch (error) {
    res.status(400).json({ error: error.message || "Unable to finish admin setup." });
  }
});

app.post("/api/admin/auth/login", (req, res) => {
  cleanupMemory();
  const store = readSecurityStore();
  const email = normalizeEmail(req.body?.email);
  const password = String(req.body?.password || "");
  const status = buildSecurityStatus(store);

  if (status.needsSetup) {
    res.status(400).json({ error: "Admin security has not been initialized yet." });
    return;
  }

  if (!isAuthorizedAdminEmail(email)) {
    res.status(403).json({ error: "Only configured admin accounts can access admin security." });
    return;
  }

  if (!String(store.password || "").trim()) {
    res.status(400).json({ error: "Admin password is not configured." });
    return;
  }

  if (password !== store.password) {
    res.status(401).json({ error: "Incorrect admin password." });
    return;
  }

  const availableOtpMethods = getEnabledOtpMethods(store);

  if (availableOtpMethods.length === 0) {
    res.status(400).json({ error: "No OTP delivery method is configured." });
    return;
  }

  const challengeId = createId("login");

  challenges.set(challengeId, {
    id: challengeId,
    type: "login",
    email,
    pinVerified: !String(store.pin || "").trim(),
    availableOtpMethods,
    otp: "",
    createdAt: Date.now(),
    expiresAt: Date.now() + config.otpTtlMs
  });

  res.json({
    challengeId,
    requiresPin: Boolean(String(store.pin || "").trim()),
    availableOtpMethods
  });
});

app.post("/api/admin/auth/verify-pin", (req, res) => {
  cleanupMemory();
  const challengeId = String(req.body?.challengeId || "").trim();
  const pin = String(req.body?.pin || "").trim();
  const challenge = challenges.get(challengeId);
  const store = readSecurityStore();

  if (!challenge || challenge.type !== "login") {
    res.status(400).json({ error: "Login challenge is invalid or expired." });
    return;
  }

  if (!String(store.pin || "").trim()) {
    res.status(400).json({ error: "Admin PIN is not configured." });
    return;
  }

  if (pin !== store.pin) {
    res.status(401).json({ error: "Incorrect admin PIN." });
    return;
  }

  challenge.pinVerified = true;
  challenges.set(challengeId, challenge);

  res.json({
    availableOtpMethods: challenge.availableOtpMethods
  });
});

app.post("/api/admin/auth/send-otp", async (req, res) => {
  cleanupMemory();
  const challengeId = String(req.body?.challengeId || "").trim();
  const method = String(req.body?.method || "email").trim().toLowerCase();
  const challenge = challenges.get(challengeId);

  if (!challenge || challenge.type !== "login") {
    res.status(400).json({ error: "Login challenge is invalid or expired." });
    return;
  }

  if (!challenge.pinVerified) {
    res.status(400).json({ error: "Verify the admin PIN before requesting OTP." });
    return;
  }

  if (!challenge.availableOtpMethods.includes(method)) {
    res.status(400).json({ error: "Selected OTP method is not enabled." });
    return;
  }

  const otp = createOtp();
  challenge.otp = otp;
  challenge.expiresAt = Date.now() + config.otpTtlMs;
  challenges.set(challengeId, challenge);

  try {
    const delivery = await deliverOtp(method, otp);

    res.json({
      contact: delivery.contact,
      ...(delivery.smtpDeliveryNote ? { smtpDeliveryNote: delivery.smtpDeliveryNote } : {})
    });
  } catch (error) {
    res.status(500).json({ error: error.message || "Unable to send admin OTP." });
  }
});

app.post("/api/admin/auth/verify-otp", (req, res) => {
  cleanupMemory();
  const challengeId = String(req.body?.challengeId || "").trim();
  const otp = String(req.body?.otp || "").trim();
  const challenge = challenges.get(challengeId);
  const store = readSecurityStore();

  if (!challenge || challenge.type !== "login") {
    res.status(400).json({ error: "Login challenge is invalid or expired." });
    return;
  }

  if (!challenge.pinVerified) {
    res.status(400).json({ error: "Verify the admin PIN before entering OTP." });
    return;
  }

  if (!challenge.otp || otp !== challenge.otp) {
    res.status(401).json({ error: "Incorrect OTP." });
    return;
  }

  const token = createSession(challenge.email);
  challenges.delete(challengeId);

  res.json({
    token,
    securityStatus: buildSecurityStatus(store)
  });
});

app.use("/api/admin/session", requireVerifiedAdmin);
app.use("/api/admin/security/password", requireVerifiedAdmin);
app.use("/api/admin/security/pin", requireVerifiedAdmin);
app.use("/api/admin/security/two-factor", requireVerifiedAdmin);

app.get("/api/admin/session", (req, res) => {
  const auth = requireAdminSession(req, res);

  if (!auth) {
    return;
  }

  const store = readSecurityStore();

  res.json({
    email: auth.session.email,
    securityStatus: buildSecurityStatus(store)
  });
});

app.post("/api/admin/session/logout", (req, res) => {
  const auth = requireAdminSession(req, res);

  if (!auth) {
    return;
  }

  sessions.delete(auth.token);
  res.json({ ok: true });
});

app.post("/api/admin/security/password", (req, res) => {
  const auth = requireAdminSession(req, res);

  if (!auth) {
    return;
  }

  const currentPassword = String(req.body?.currentPassword || "");
  const nextPassword = String(req.body?.nextPassword || "").trim();
  const store = readSecurityStore();

  if (String(store.password || "").trim() && currentPassword !== store.password) {
    res.status(401).json({ error: "Current admin password is incorrect." });
    return;
  }

  if (!nextPassword && !String(store.pin || "").trim()) {
    res.status(400).json({ error: "At least one admin sign-in method must stay configured." });
    return;
  }

  const nextStore = writeSecurityStore({
    ...store,
    password: nextPassword
  });

  res.json({
    securityStatus: buildSecurityStatus(nextStore)
  });
});

app.post("/api/admin/security/pin", (req, res) => {
  const auth = requireAdminSession(req, res);

  if (!auth) {
    return;
  }

  const currentPin = String(req.body?.currentPin || "");
  const nextPin = String(req.body?.nextPin || "").trim();
  const store = readSecurityStore();

  if (String(store.pin || "").trim() && currentPin !== store.pin) {
    res.status(401).json({ error: "Current admin PIN is incorrect." });
    return;
  }

  if (!nextPin && !String(store.password || "").trim()) {
    res.status(400).json({ error: "At least one admin sign-in method must stay configured." });
    return;
  }

  const nextStore = writeSecurityStore({
    ...store,
    pin: nextPin
  });

  res.json({
    securityStatus: buildSecurityStatus(nextStore)
  });
});

app.post("/api/admin/security/two-factor", (req, res) => {
  const auth = requireAdminSession(req, res);

  if (!auth) {
    return;
  }

  try {
    const store = readSecurityStore();
    const nextStore = writeSecurityStore({
      ...store,
      otpPreferences: ensureEnabledOtpMethod(store, {
        email: req.body?.enableEmailOtp,
        sms: req.body?.enableSmsOtp
      })
    });

    res.json({
      securityStatus: buildSecurityStatus(nextStore)
    });
  } catch (error) {
    res.status(400).json({ error: error.message || "Unable to update OTP preferences." });
  }
});

// Razorpay Order Creation Endpoint
app.post("/create-order", async (req, res) => {
  const { amount, currency = "INR" } = req.body;

  if (!amount || amount <= 0) {
    return res.status(400).json({ error: "Invalid amount." });
  }

  const options = {
    amount: Math.round(Number(amount) * 100), // Amount in paise
    currency,
    receipt: `receipt_${shortid.generate()}`,
    payment_capture: 1
  };

  try {
    const response = await razorpay.orders.create(options);
    res.json(response);
  } catch (error) {
    console.error("Razorpay Order Error:", error);
    res.status(500).json({ error: "Unable to create Razorpay order." });
  }
});

app.post("/api/payment/create-order", async (req, res) => {
  const { amount, currency = "INR" } = req.body;

  if (!amount || amount <= 0) {
    return res.status(400).json({ error: "Invalid amount." });
  }

  // Check if keys are still placeholders
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
    console.error("Razorpay Error: API keys are missing or still set to placeholders in .env");
    return res.status(401).json({ 
      error: "Razorpay authentication failed. Please update RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in your .env file with real keys from the Razorpay dashboard." 
    });
  }

  const options = {
    amount: Math.round(amount * 100), // Amount in paise (e.g., 1000 paise = 10.00 INR)
    currency,
    receipt: `receipt_${shortid.generate()}`,
    payment_capture: 1 // Auto-capture payment
  };

  try {
    const response = await razorpay.orders.create(options);
    res.json({
      id: response.id,
      currency: response.currency,
      amount: response.amount,
      key_id: process.env.RAZORPAY_KEY_ID
    });
  } catch (error) {
    console.error("Razorpay Order Error:", error);
    res.status(500).json({ error: "Unable to create Razorpay order." });
  }
});

app.post("/api/orders/send-invoice", authRateLimiter({ max: 40 }), async (req, res) => {
  const order = req.body?.order;
  const customerEmail = normalizeEmail(order?.customer?.email || order?.userEmail);

  if (!customerEmail) {
    res.status(400).json({ error: "Customer email is required." });
    return;
  }

  const result = config.invoiceWebhook.url
    ? await sendInvoiceViaAppsScript(order, customerEmail)
    : await sendEmailViaSmtp(...(() => {
        const { subject, text, html } = buildInvoiceEmail(order);
        return [subject, text, customerEmail, { html }];
      })());

  if (!result.success) {
    res.status(500).json({
      error: "Unable to send invoice email.",
      hint: result.hint || result.error || ""
    });
    return;
  }

  res.json({ success: true });
});

app.post("/api/auth/signup", (req, res) => {
  cleanupMemory();
  const name = String(req.body?.name || "").trim();
  const email = normalizeEmail(req.body?.email);
  const password = String(req.body?.password || "");

  if (!name || !email || !password) {
    res.status(400).json({ error: "Name, email, and password are required." });
    return;
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: "Enter a valid email address." });
    return;
  }

  if (password.length < 8) {
    res.status(400).json({ error: "Password must be at least 8 characters long." });
    return;
  }

  const store = readUserAuthStore();
  const exists = store.users.some((entry) => normalizeEmail(entry.email) === email);

  if (exists) {
    res.status(409).json({ error: "An account already exists for this email." });
    return;
  }

  const { salt, hash } = hashPassword(password);
  const now = Date.now();
  const role = isAuthorizedAdminEmail(email) ? "admin" : "customer";

  const nextUser = {
    id: createId("usr"),
    name,
    email,
    passwordHash: hash,
    passwordSalt: salt,
    role,
    status: "active",
    joinedAt: now,
    lastLoginAt: now,
    auraPoints: 0
  };

  const token = createUserSession(email);
  const nextStore = addActivityLog(
    {
      ...store,
      users: [nextUser, ...store.users]
    },
    {
      email,
      action: "signup",
      ip: req.ip
    }
  );
  writeUserAuthStore(nextStore);

  res.json({
    token,
    user: sanitizeUserForClient(nextUser)
  });
});

app.post("/api/auth/login", (req, res) => {
  cleanupMemory();
  const email = normalizeEmail(req.body?.email);
  const password = String(req.body?.password || "");
  const store = readUserAuthStore();
  const existingUser = store.users.find((entry) => normalizeEmail(entry.email) === email);

  if (!existingUser) {
    res.status(401).json({ error: "Invalid email or password." });
    return;
  }

  if (!verifyPassword(password, existingUser.passwordSalt, existingUser.passwordHash)) {
    res.status(401).json({ error: "Invalid email or password." });
    return;
  }

  if (existingUser.status === "blocked") {
    res.status(403).json({ error: "This account is blocked. Contact support." });
    return;
  }

  existingUser.lastLoginAt = Date.now();
  const token = createUserSession(email);
  const nextStore = addActivityLog(store, {
    email,
    action: "login",
    ip: req.ip
  });
  writeUserAuthStore(nextStore);

  res.json({
    token,
    user: sanitizeUserForClient(existingUser)
  });
});

app.get("/api/auth/session", (req, res) => {
  const auth = requireUserSession(req, res);

  if (!auth) {
    return;
  }

  const store = readUserAuthStore();
  const existingUser = store.users.find(
    (entry) => normalizeEmail(entry.email) === normalizeEmail(auth.session.email)
  );

  if (!existingUser) {
    userSessions.delete(auth.token);
    res.status(401).json({ error: "User session is no longer valid." });
    return;
  }

  res.json({
    user: sanitizeUserForClient(existingUser)
  });
});

app.post("/api/auth/logout", (req, res) => {
  const auth = requireUserSession(req, res);

  if (!auth) {
    return;
  }

  const store = readUserAuthStore();
  const nextStore = addActivityLog(store, {
    email: auth.session.email,
    action: "logout",
    ip: req.ip
  });
  writeUserAuthStore(nextStore);
  userSessions.delete(auth.token);

  res.json({ ok: true });
});

app.get("/api/admin/users", requireVerifiedAdmin, (req, res) => {
  const store = readUserAuthStore();

  res.json({
    users: store.users.map((entry) => sanitizeUserForClient(entry))
  });
});

app.get("/api/admin/users/activity", requireVerifiedAdmin, (req, res) => {
  const store = readUserAuthStore();

  res.json({
    logs: (Array.isArray(store.activityLogs) ? store.activityLogs : []).slice(0, 500)
  });
});

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    name: config.appName,
    cors: {
      allowedOrigins: allowedOrigins.map((entry) => entry.replace(/\/$/, "")),
      vercelPreviewAllowed: true
    },
    time: new Date().toISOString()
  });
});

app.post("/api/seo/product", async (req, res) => {
  const product = req.body?.product;

  if (!product || typeof product !== "object") {
    res.status(400).json({ error: "Product payload is required." });
    return;
  }

  try {
    let aiSeo = null;

    try {
      aiSeo = await generateSeoWithOpenAI(product);
    } catch (error) {
      console.warn("AI SEO generation skipped:", error?.message || error);
    }

    const seo = normalizeSeoPayload(product, aiSeo);
    res.json({ seo });
  } catch (error) {
    console.error("SEO generation failed:", error);
    res.status(500).json({ error: "Unable to generate SEO data right now." });
  }
});

app.get("/feed.xml", async (_req, res) => {
  try {
    const snapshot = await loadPublicStoreSnapshot();
    const xml = buildMerchantFeedXml({
      products: snapshot?.products || [],
      settings: snapshot?.settings || {}
    });

    res.status(200);
    res.type("application/xml");
    res.charset = "utf-8";
    res.set("Cache-Control", "public, max-age=300, s-maxage=300");
    res.set("X-Content-Type-Options", "nosniff");
    res.send(Buffer.from(xml, "utf8"));
  } catch (error) {
    console.error("Merchant feed generation failed:", error);
    res.status(503).type("text/plain").send("Feed temporarily unavailable.");
  }
});

app.get("/sitemap.xml", async (_req, res) => {
  try {
    const snapshot = await loadPublicStoreSnapshot();
    const xml = buildSitemapXml({
      products: snapshot?.products || []
    });

    res.set("Content-Type", "application/xml; charset=utf-8");
    res.set("Cache-Control", "public, max-age=300");
    res.set("X-Content-Type-Options", "nosniff");
    res.send(xml);
  } catch (error) {
    console.error("Sitemap generation failed:", error);
    res.status(503).type("text/plain").send("Sitemap temporarily unavailable.");
  }
});

app.get("/robots.txt", (_req, res) => {
  res
    .type("text/plain")
    .send(
      [
        "User-agent: *",
        "Allow: /",
        `Sitemap: ${STORE_BASE_URL}/sitemap.xml`,
        `Feed: ${STORE_BASE_URL}/feed.xml`
      ].join("\n")
    );
});

app.post("/upload", imageUpload.single("file"), async (req, res) => {
  if (!process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    res.status(500).json({ error: "Cloudinary API credentials are not configured." });
    return;
  }

  if (!req.file) {
    res.status(400).json({ error: 'No file uploaded. Use multipart field name "file".' });
    return;
  }

  try {
    const dataUri = `data:${req.file.mimetype};base64,${req.file.buffer.toString("base64")}`;
    const uploadOptions = {
      folder: "products"
    };
    const uploadPreset = String(process.env.CLOUDINARY_UPLOAD_PRESET || "").trim();

    if (uploadPreset) {
      uploadOptions.upload_preset = uploadPreset;
    }

    const result = await cloudinary.uploader.upload(dataUri, uploadOptions);

    res.json({
      url: result.secure_url,
      image: result.secure_url
    });
  } catch (error) {
    console.error("Cloudinary upload error:", error);
    res.status(500).json({ error: error.message || "Upload failed." });
  }
});

app.post("/products", (req, res) => {
  const name = String(req.body?.name || "").trim();
  const image = String(req.body?.image || "").trim();

  if (!name || !image) {
    res.status(400).json({ error: "name and image are required." });
    return;
  }

  productsMemoryStore.push({ name, image });
  res.status(201).json({ name, image });
});

app.get("/products", (_req, res) => {
  res.json(
    productsMemoryStore.map((entry) => ({
      name: entry.name,
      image: entry.image
    }))
  );
});

app.listen(config.port, () => {
  console.info(`Backend server listening on port ${config.port}`);
});

