import express, { type NextFunction, type Request, type Response } from "express";
import fs from "fs";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import pg from "pg";

const { Pool } = pg;

const ADMIN_EMAIL = "bibekdeka97@gmail.com";

interface FirebaseClientConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseClientConfig | null {
  try {
    const configPath = path.join(process.cwd(), "firebase-applet-config.json");
    const raw = fs.readFileSync(configPath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.apiKey === "string" && typeof parsed.projectId === "string") {
      return parsed;
    }
  } catch (err) {
    console.warn("Could not load firebase-applet-config.json on server:", err);
  }
  return null;
}

const firebaseConfig = loadFirebaseConfig();

interface AuthenticatedRequest extends Request {
  authUser?: {
    uid: string;
    email: string;
    emailVerified: boolean;
    idToken: string;
  };
}

function normalizeTimestampMs(val: unknown): number {
  if (typeof val === "number" && Number.isFinite(val)) {
    return Math.round(val);
  }
  if (typeof val === "string" && val.trim() !== "") {
    const asNum = Number(val);
    if (Number.isFinite(asNum)) return Math.round(asNum);
    const parsedDate = Date.parse(val);
    if (Number.isFinite(parsedDate)) return parsedDate;
  }
  if (val && typeof val === "object") {
    const obj = val as Record<string, unknown>;
    const seconds =
      typeof obj.seconds === "number"
        ? obj.seconds
        : typeof obj._seconds === "number"
        ? obj._seconds
        : null;
    if (seconds !== null && Number.isFinite(seconds)) {
      const nanos =
        typeof obj.nanoseconds === "number"
          ? obj.nanoseconds
          : typeof obj._nanoseconds === "number"
          ? obj._nanoseconds
          : 0;
      return Math.round(seconds * 1000 + nanos / 1e6);
    }
  }
  return Date.now();
}

async function verifyFirebaseIdToken(idToken: string): Promise<{
  uid: string;
  email: string;
  emailVerified: boolean;
}> {
  if (!firebaseConfig?.apiKey) {
    throw new Error("Firebase server configuration is unavailable.");
  }

  const lookupRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken }),
    }
  );

  if (!lookupRes.ok) {
    const errText = await lookupRes.text().catch(() => "");
    throw new Error(`Invalid authentication token (${lookupRes.status}): ${errText}`);
  }

  const data = (await lookupRes.json()) as {
    users?: Array<{
      localId?: string;
      email?: string;
      emailVerified?: boolean;
      disabled?: boolean;
    }>;
  };

  const user = data.users?.[0];
  if (!user || !user.localId || user.disabled) {
    throw new Error("Authenticated user account was not found or is disabled.");
  }

  return {
    uid: user.localId,
    email: (user.email || "").toLowerCase(),
    emailVerified: Boolean(user.emailVerified),
  };
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return res.status(401).json({ error: "Authentication required. Missing Bearer token." });
  }

  const idToken = match[1].trim();
  if (!idToken) {
    return res.status(401).json({ error: "Authentication required. Empty Bearer token." });
  }

  try {
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified.emailVerified) {
      return res.status(403).json({ error: "A verified email address is required." });
    }
    req.authUser = { ...verified, idToken };
    return next();
  } catch (err: any) {
    return res.status(401).json({ error: err?.message || "Invalid or expired session token." });
  }
}

async function checkIsFirestoreAdmin(uid: string, idToken: string): Promise<boolean> {
  if (!firebaseConfig?.projectId) return false;
  const dbId = firebaseConfig.firestoreDatabaseId || "(default)";
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents/admins/${encodeURIComponent(uid)}`;
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  await requireAuth(req, res, async () => {
    const authUser = req.authUser;
    if (!authUser) {
      return res.status(401).json({ error: "Authentication required." });
    }
    if (authUser.email === ADMIN_EMAIL) {
      return next();
    }
    const isAdminDoc = await checkIsFirestoreAdmin(authUser.uid, authUser.idToken);
    if (isAdminDoc) {
      return next();
    }
    return res.status(403).json({ error: "Administrator access required." });
  });
}

function isTransientError(err: any): boolean {
  const status = err?.status || err?.statusCode || err?.code;
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const msg = String(err?.message || "").toLowerCase();
  return (
    msg.includes("rate limit") ||
    msg.includes("quota") ||
    msg.includes("timeout") ||
    msg.includes("temporarily unavailable") ||
    msg.includes("econnreset") ||
    msg.includes("fetch failed")
  );
}

async function callWithBackoff<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt === maxAttempts || !isTransientError(err)) {
        throw err;
      }
      const delayMs = Math.min(4000, 500 * Math.pow(2, attempt - 1)) + Math.floor(Math.random() * 250);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

// Establish database pool if DATABASE_URL is set, using lazy/defensive initialization
let pool: pg.Pool | null = null;
if (process.env.DATABASE_URL) {
  try {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: {
        rejectUnauthorized: false,
      },
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 30000,
      max: 5,
      allowExitOnIdle: true,
    });
    pool.on("error", (err: any) => {
      console.warn("PostgreSQL Pool notice (handled gracefully):", err?.message || err);
    });
  } catch (err) {
    console.warn("PostgreSQL connection pool not initialized:", err);
  }
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Initialize the Gemini client strictly on the server-side
  const apiKey = process.env.GEMINI_API_KEY || "";
  let ai: GoogleGenAI | null = null;
  if (apiKey) {
    try {
      ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });
    } catch (e) {
      console.error("Failed to initialize GoogleGenAI client:", e);
    }
  } else {
    console.warn("GEMINI_API_KEY is not configured. AI insights endpoint will return 503.");
  }

  app.use(express.json({ limit: "2mb" }));

  // Table initialization for data redundancy with safe retries and connection cleanup
  async function initPostgresBackup(retries = 2) {
    if (!pool) {
      console.log("No PostgreSQL Pool configured. Render database backup is disabled locally.");
      return;
    }

    for (let attempt = 1; attempt <= retries; attempt++) {
      let client: pg.PoolClient | null = null;
      try {
        client = await pool.connect();
        await client.query(`
          CREATE TABLE IF NOT EXISTS expenses_backup (
            id VARCHAR(255) PRIMARY KEY,
            description TEXT,
            amount DECIMAL(15, 2),
            date VARCHAR(50),
            category VARCHAR(255),
            paid_by VARCHAR(255),
            created_at BIGINT,
            created_by_name VARCHAR(255),
            created_by_email VARCHAR(255),
            splits JSONB,
            synced_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
          );

          CREATE TABLE IF NOT EXISTS incomes_backup (
            id VARCHAR(255) PRIMARY KEY,
            source TEXT,
            amount DECIMAL(15, 2),
            category VARCHAR(255),
            date VARCHAR(50),
            notes TEXT,
            created_at BIGINT,
            created_by VARCHAR(255),
            created_by_name VARCHAR(255),
            synced_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
          );

          CREATE TABLE IF NOT EXISTS members_backup (
            id VARCHAR(255) PRIMARY KEY,
            name VARCHAR(255),
            email VARCHAR(255),
            role VARCHAR(255),
            shares DECIMAL(15, 2),
            synced_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
          );
        `);

        console.log("Render PostgreSQL backup tables initialized successfully.");
        return;
      } catch (error: any) {
        if (attempt < retries) {
          console.warn(
            `PostgreSQL initialization attempt ${attempt} warning (${error?.message || error}). Retrying in 2 seconds...`
          );
          await new Promise((res) => setTimeout(res, 2000));
        } else {
          console.warn(
            "Render PostgreSQL backup tables initialization deferred (will connect on-demand during sync):",
            error?.message || error
          );
        }
      } finally {
        if (client) {
          try {
            client.release();
          } catch {
            // client already closed
          }
        }
      }
    }
  }

  initPostgresBackup().catch((e) => console.warn("Deferred backup init notice:", e?.message || e));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, timestamp: Date.now() });
  });

  app.get("/api/backup/status", requireAuth, async (_req, res) => {
    if (!pool) {
      return res.json({
        configured: false,
        status: "disabled",
        message: "No Render DATABASE_URL environment variable provided.",
        counts: { expenses: 0, incomes: 0, members: 0 },
      });
    }

    let client: pg.PoolClient | null = null;
    try {
      client = await pool.connect();
      const expRes = await client.query("SELECT COUNT(*) FROM expenses_backup");
      const incRes = await client.query("SELECT COUNT(*) FROM incomes_backup");
      const memRes = await client.query("SELECT COUNT(*) FROM members_backup");

      return res.json({
        configured: true,
        status: "active",
        message: "Render PostgreSQL Database Connected and Healthy.",
        counts: {
          expenses: parseInt(expRes.rows[0]?.count || "0", 10),
          incomes: parseInt(incRes.rows[0]?.count || "0", 10),
          members: parseInt(memRes.rows[0]?.count || "0", 10),
        },
      });
    } catch (err: any) {
      return res.status(503).json({
        configured: true,
        status: "error",
        message: `Database connection error: ${err?.message || err}`,
        counts: { expenses: 0, incomes: 0, members: 0 },
      });
    } finally {
      if (client) {
        try {
          client.release();
        } catch {
          // ignore
        }
      }
    }
  });

  app.post("/api/backup/sync", requireAdmin, async (req, res) => {
    const { expenses, incomes, members } = req.body ?? {};

    if (!pool) {
      return res.status(400).json({
        success: false,
        count: 0,
        error: "PostgreSQL Database pool is not initialized.",
      });
    }

    if (
      (expenses !== undefined && !Array.isArray(expenses)) ||
      (incomes !== undefined && !Array.isArray(incomes)) ||
      (members !== undefined && !Array.isArray(members))
    ) {
      return res.status(400).json({
        success: false,
        count: 0,
        error: "expenses, incomes, and members must be arrays when provided.",
      });
    }

    let client: pg.PoolClient | null = null;
    try {
      client = await pool.connect();
      await client.query("BEGIN");

      let totalSynced = 0;

      if (Array.isArray(members) && members.length > 0) {
        for (const m of members) {
          if (!m?.id) continue;
          const sharesVal = Number(m.shares);
          await client.query(
            `
            INSERT INTO members_backup (id, name, email, role, shares, synced_at)
            VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)
            ON CONFLICT (id) DO UPDATE SET
              name = EXCLUDED.name,
              email = EXCLUDED.email,
              role = EXCLUDED.role,
              shares = EXCLUDED.shares,
              synced_at = CURRENT_TIMESTAMP
          `,
            [
              String(m.id),
              String(m.name || ""),
              String(m.email || ""),
              String(m.role || ""),
              Number.isFinite(sharesVal) ? sharesVal : 0,
            ]
          );
          totalSynced++;
        }
      }

      if (Array.isArray(expenses) && expenses.length > 0) {
        for (const e of expenses) {
          if (!e?.id) continue;
          const amountVal = Number(e.amount);
          const createdAtVal = normalizeTimestampMs(e.createdAt);
          await client.query(
            `
            INSERT INTO expenses_backup (id, description, amount, date, category, paid_by, created_at, created_by_name, created_by_email, splits, synced_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CURRENT_TIMESTAMP)
            ON CONFLICT (id) DO UPDATE SET
              description = EXCLUDED.description,
              amount = EXCLUDED.amount,
              date = EXCLUDED.date,
              category = EXCLUDED.category,
              paid_by = EXCLUDED.paid_by,
              created_at = EXCLUDED.created_at,
              created_by_name = EXCLUDED.created_by_name,
              created_by_email = EXCLUDED.created_by_email,
              splits = EXCLUDED.splits,
              synced_at = CURRENT_TIMESTAMP
          `,
            [
              String(e.id),
              String(e.description || ""),
              Number.isFinite(amountVal) ? amountVal : 0,
              String(e.date || ""),
              String(e.category || ""),
              String(e.paidBy || ""),
              createdAtVal,
              String(e.createdByName || ""),
              String(e.createdByEmail || ""),
              JSON.stringify(Array.isArray(e.splits) ? e.splits : []),
            ]
          );
          totalSynced++;
        }
      }

      if (Array.isArray(incomes) && incomes.length > 0) {
        for (const inc of incomes) {
          if (!inc?.id) continue;
          const amountVal = Number(inc.amount);
          const createdAtVal = normalizeTimestampMs(inc.createdAt);
          await client.query(
            `
            INSERT INTO incomes_backup (id, source, amount, category, date, notes, created_at, created_by, created_by_name, synced_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CURRENT_TIMESTAMP)
            ON CONFLICT (id) DO UPDATE SET
              source = EXCLUDED.source,
              amount = EXCLUDED.amount,
              category = EXCLUDED.category,
              date = EXCLUDED.date,
              notes = EXCLUDED.notes,
              created_at = EXCLUDED.created_at,
              created_by = EXCLUDED.created_by,
              created_by_name = EXCLUDED.created_by_name,
              synced_at = CURRENT_TIMESTAMP
          `,
            [
              String(inc.id),
              String(inc.source || ""),
              Number.isFinite(amountVal) ? amountVal : 0,
              String(inc.category || ""),
              String(inc.date || ""),
              String(inc.notes || ""),
              createdAtVal,
              String(inc.createdBy || ""),
              String(inc.createdByName || ""),
            ]
          );
          totalSynced++;
        }
      }

      await client.query("COMMIT");
      return res.json({ success: true, count: totalSynced });
    } catch (error: any) {
      if (client) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // transaction already terminated
        }
      }
      console.warn("Backup sync notice:", error?.message || error);
      return res.status(500).json({
        success: false,
        count: 0,
        error: error?.message || String(error),
      });
    } finally {
      if (client) {
        try {
          client.release();
        } catch {
          // ignore
        }
      }
    }
  });

  app.get("/api/render/deploy/status", requireAdmin, async (_req, res) => {
    const renderApiKey = process.env.RENDER_API_KEY || "";
    const blueprintId = process.env.RENDER_BLUEPRINT_ID || "";

    if (!renderApiKey || !blueprintId) {
      return res.json({
        configured: false,
        success: true,
        blueprintId: blueprintId || null,
        blueprint: null,
        runs: [],
        services: [],
      });
    }

    try {
      const bpRes = await fetch(
        `https://api.render.com/v1/blueprints/${encodeURIComponent(blueprintId)}`,
        {
          headers: {
            Authorization: `Bearer ${renderApiKey}`,
            Accept: "application/json",
          },
        }
      );

      let blueprintInfo = null;
      if (bpRes.ok) {
        blueprintInfo = await bpRes.json();
      } else {
        console.warn(`Render API: Could not fetch blueprint ${blueprintId}. Status: ${bpRes.status}`);
      }

      const runsRes = await fetch(
        `https://api.render.com/v1/blueprints/${encodeURIComponent(blueprintId)}/runs`,
        {
          headers: {
            Authorization: `Bearer ${renderApiKey}`,
            Accept: "application/json",
          },
        }
      );

      let runsHistory = [];
      if (runsRes.ok) {
        runsHistory = await runsRes.json();
      } else {
        console.warn(`Render API: Could not fetch runs for blueprint ${blueprintId}. Status: ${runsRes.status}`);
      }

      const servicesRes = await fetch(`https://api.render.com/v1/services?limit=100`, {
        headers: {
          Authorization: `Bearer ${renderApiKey}`,
          Accept: "application/json",
        },
      });

      let servicesList = [];
      if (servicesRes.ok) {
        servicesList = await servicesRes.json();
      } else {
        console.warn(`Render API: Could not fetch services list. Status: ${servicesRes.status}`);
      }

      return res.json({
        configured: true,
        success: true,
        blueprintId,
        blueprint: blueprintInfo,
        runs: runsHistory,
        services: servicesList,
      });
    } catch (err: any) {
      console.error("Render API query failed:", err);
      return res.status(502).json({
        configured: true,
        success: false,
        error: err?.message || String(err),
        message: "Network request failed while connecting to Render REST APIs.",
      });
    }
  });

  app.post("/api/render/deploy/trigger", requireAdmin, async (_req, res) => {
    const renderApiKey = process.env.RENDER_API_KEY || "";
    const blueprintId = process.env.RENDER_BLUEPRINT_ID || "";

    if (!renderApiKey || !blueprintId) {
      return res.status(400).json({
        success: false,
        error: "Render deployment integration is not configured on the server.",
      });
    }

    try {
      const runRes = await fetch(
        `https://api.render.com/v1/blueprints/${encodeURIComponent(blueprintId)}/runs`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${renderApiKey}`,
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({}),
        }
      );

      if (!runRes.ok) {
        const errorText = await runRes.text();
        return res.status(runRes.status).json({
          success: false,
          error: `Render API rejected transaction: ${errorText}`,
        });
      }

      const runData = await runRes.json();
      return res.json({
        success: true,
        message: "Render blueprint deploy triggered successfully!",
        run: runData,
      });
    } catch (err: any) {
      console.error("Failed to trigger Render blueprint run:", err);
      return res.status(502).json({
        success: false,
        error: err?.message || String(err),
      });
    }
  });

  app.post("/api/render/services/:serviceId/deploy", requireAdmin, async (req, res) => {
    const renderApiKey = process.env.RENDER_API_KEY || "";
    const { serviceId } = req.params;

    if (!serviceId || !/^[a-zA-Z0-9_-]{1,128}$/.test(serviceId)) {
      return res.status(400).json({
        success: false,
        error: "Invalid Render service ID.",
      });
    }

    if (!renderApiKey) {
      return res.status(400).json({
        success: false,
        error: "Render API key is not configured on the server.",
      });
    }

    try {
      const deployRes = await fetch(
        `https://api.render.com/v1/services/${encodeURIComponent(serviceId)}/deploys`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${renderApiKey}`,
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({}),
        }
      );

      if (!deployRes.ok) {
        const errorText = await deployRes.text();
        return res.status(deployRes.status).json({
          success: false,
          error: `Service deployment request rejected: ${errorText}`,
        });
      }

      const deployData = await deployRes.json();
      return res.json({
        success: true,
        message: "Render Service rebuild triggered successfully!",
        deploy: deployData,
      });
    } catch (err: any) {
      console.error("Failed to trigger Render service deployment:", err);
      return res.status(502).json({
        success: false,
        error: err?.message || String(err),
      });
    }
  });

  app.post("/api/gemini/insights", requireAuth, async (req, res) => {
    const { expenses, monthlyTarget, totalIncomes } = req.body ?? {};
    if (!expenses || !Array.isArray(expenses)) {
      return res.status(400).json({ error: "Invalid expenses data. Must be an array." });
    }

    if (expenses.length === 0) {
      return res.json({ insights: [] });
    }

    if (!ai) {
      return res.status(503).json({ error: "AI insights service is not configured on the server." });
    }

    const sanitizedExpenses = expenses.slice(0, 80).map((e: any) => ({
      description: String(e?.description || "").slice(0, 200),
      amount: Number(e?.amount) || 0,
      category: String(e?.category || "General").slice(0, 80),
      date: String(e?.date || "").slice(0, 32),
      paidBy: String(e?.paidBy || "").slice(0, 80),
    }));

    const contextLines: string[] = [];
    if (typeof monthlyTarget === "number" && Number.isFinite(monthlyTarget) && monthlyTarget > 0) {
      contextLines.push(`Monthly Budget Target: ₹${monthlyTarget}`);
    }
    if (typeof totalIncomes === "number" && Number.isFinite(totalIncomes) && totalIncomes >= 0) {
      contextLines.push(`Total Recorded Incomes: ₹${totalIncomes}`);
    }

    try {
      const response = await callWithBackoff(() =>
        ai!.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: [
            "Analyze the following cooperative organization expenses (currency is INR ₹) and provide 3 to 4 concise, data-backed insights covering month-over-month variance, top category concentration, budget pacing, and concrete cost control recommendations.",
            ...(contextLines.length > 0 ? [contextLines.join(" | ")] : []),
            `Expenses:\n${JSON.stringify(sanitizedExpenses)}`,
          ].join("\n\n"),
          config: {
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.STRING,
              },
            },
          },
        })
      );

      const text = (response.text || "").trim();
      if (!text) {
        return res.status(502).json({ error: "AI model returned an empty response." });
      }

      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) {
        return res.status(502).json({ error: "AI model returned an unexpected response format." });
      }

      const insights = parsed
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .slice(0, 6);

      return res.json({ insights });
    } catch (err: any) {
      console.error("Gemini insights generation failed:", err);
      const statusCode =
        typeof err?.status === "number" && err.status >= 400 && err.status < 600
          ? err.status
          : 502;
      return res.status(statusCode).json({
        error: err?.message || "Failed to generate financial insights.",
      });
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
