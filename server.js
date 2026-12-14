const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");
const express = require("express");
const session = require("express-session");
const { rateLimit } = require("express-rate-limit");
const helmet = require("helmet");

const app = express();
const port = Number(process.env.PORT) || 3006;
const isProduction = process.env.NODE_ENV === "production";
const sessionSecret = process.env.SESSION_SECRET || (!isProduction ? crypto.randomBytes(48).toString("hex") : "");

if (!sessionSecret || sessionSecret.length < 32) {
  throw new Error("Set SESSION_SECRET to a random value of at least 32 characters.");
}

const dataDirectory = path.join(__dirname, "data");
fs.mkdirSync(dataDirectory, { recursive: true });
const database = new Database(path.join(dataDirectory, "cognifyz.sqlite"));
database.pragma("journal_mode = WAL");
database.pragma("foreign_keys = ON");

database.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ideas (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    status TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ideas_user_updated ON ideas(user_id, updated_at DESC);
`);

app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "https://cdn.jsdelivr.net"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "https://cdn.jsdelivr.net", "data:"],
      imgSrc: ["'self'", "data:"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: isProduction ? [] : null,
    },
  },
  crossOriginEmbedderPolicy: false,
}));
app.use(express.json({ limit: "20kb" }));
app.use(session({
  name: "cognifyz.sid",
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction,
    maxAge: 8 * 60 * 60 * 1000,
  },
}));
app.get("/healthz", (req, res) => {
  return res.json({ status: "ok" });
});
app.use(express.static(path.join(__dirname, "public")));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many authentication attempts. Please wait and try again." },
});
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statuses = new Set(["Planned", "In progress", "Completed"]);
const categories = new Set(["Design", "Development", "Research", "Marketing"]);
const findUserById = database.prepare("SELECT id, name, email FROM users WHERE id = ?");
const findUserByEmail = database.prepare("SELECT id, name, email, password_hash FROM users WHERE email = ?");
const findIdeaByOwner = database.prepare("SELECT id, title, category, status, description, created_at AS createdAt, updated_at AS updatedAt FROM ideas WHERE id = ? AND user_id = ?");

function cleanString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function sendValidation(res, details) {
  return res.status(400).json({ error: "Please correct the highlighted fields.", details });
}

function validateCredentials(body, isRegistration) {
  const source = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const name = cleanString(source.name);
  const email = cleanString(source.email).toLowerCase();
  const password = typeof source.password === "string" ? source.password : "";
  const details = {};

  if (isRegistration && (name.length < 2 || name.length > 80)) {
    details.name = "Name must be between 2 and 80 characters.";
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    details.email = "Enter a valid email address.";
  }
  if (isRegistration) {
    if (password.length < 10 || password.length > 128) {
      details.password = "Password must be between 10 and 128 characters.";
    } else {
      if (/\s/.test(password)) details.password = "Do not include spaces.";
      else if (!/[A-Z]/.test(password)) details.password = "Include an uppercase letter.";
      else if (!/[a-z]/.test(password)) details.password = "Include a lowercase letter.";
      else if (!/\d/.test(password)) details.password = "Include a number.";
      else if (!/[^A-Za-z0-9\s]/.test(password)) details.password = "Include a symbol.";
    }
  } else if (password.length === 0 || password.length > 128) {
    details.password = "Enter your password.";
  }

  return { name, email, password, details };
}

function validateIdea(body) {
  const source = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const idea = {
    title: cleanString(source.title),
    category: cleanString(source.category),
    status: cleanString(source.status),
    description: cleanString(source.description),
  };
  const details = {};
  if (idea.title.length < 3 || idea.title.length > 80) details.title = "Title must be between 3 and 80 characters.";
  if (!categories.has(idea.category)) details.category = "Choose one of the listed categories.";
  if (!statuses.has(idea.status)) details.status = "Choose one of the listed statuses.";
  if (idea.description.length > 500) details.description = "Description must be 500 characters or fewer.";
  return { idea, details };
}

function requireAuthenticated(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).json({ error: "Please sign in to continue." });
  }
  const user = findUserById.get(req.session.userId);
  if (!user) {
    return req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie("cognifyz.sid");
      return res.status(401).json({ error: "Your session is no longer valid. Please sign in again." });
    });
  }
  req.user = user;
  next();
}

function requireCsrf(req, res, next) {
  const submittedToken = req.get("X-CSRF-Token");
  if (!req.session.csrfToken || submittedToken !== req.session.csrfToken) {
    return res.status(403).json({ error: "Security token missing or expired. Refresh your session and try again." });
  }
  next();
}

function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => error ? reject(error) : resolve());
  });
}

function saveSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((error) => error ? reject(error) : resolve());
  });
}

app.post("/api/auth/register", authLimiter, async (req, res, next) => {
  const { name, email, password, details } = validateCredentials(req.body, true);
  if (Object.keys(details).length) return sendValidation(res, details);

  try {
    if (findUserByEmail.get(email)) {
      return res.status(409).json({ error: "An account with this email already exists.", details: { email: "Use another email or sign in." } });
    }
    const user = { id: crypto.randomUUID(), name, email, passwordHash: await bcrypt.hash(password, 12) };
    database.prepare("INSERT INTO users (id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(user.id, user.name, user.email, user.passwordHash, new Date().toISOString());
    await regenerateSession(req);
    req.session.userId = user.id;
    req.session.csrfToken = crypto.randomBytes(32).toString("hex");
    await saveSession(req);
    return res.status(201).json({ data: { user: { id: user.id, name: user.name, email: user.email }, csrfToken: req.session.csrfToken } });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({ error: "An account with this email already exists." });
    }
    return next(error);
  }
});

app.post("/api/auth/login", authLimiter, async (req, res, next) => {
  const { email, password, details } = validateCredentials(req.body, false);
  if (Object.keys(details).length) return sendValidation(res, details);

  try {
    const account = findUserByEmail.get(email);
    const passwordMatches = account && await bcrypt.compare(password, account.password_hash);
    if (!passwordMatches) {
      return res.status(401).json({ error: "Email or password is incorrect." });
    }
    await regenerateSession(req);
    req.session.userId = account.id;
    req.session.csrfToken = crypto.randomBytes(32).toString("hex");
    await saveSession(req);
    return res.json({ data: { user: { id: account.id, name: account.name, email: account.email }, csrfToken: req.session.csrfToken } });
  } catch (error) {
    return next(error);
  }
});

app.get("/api/auth/me", requireAuthenticated, (req, res) => {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString("hex");
  return res.json({ data: { user: req.user, csrfToken: req.session.csrfToken } });
});

app.post("/api/auth/logout", requireAuthenticated, requireCsrf, (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie("cognifyz.sid", { httpOnly: true, sameSite: "lax", secure: isProduction });
    return res.status(204).end();
  });
});

app.get("/api/ideas", requireAuthenticated, (req, res) => {
  const data = database.prepare(`
    SELECT id, title, category, status, description, created_at AS createdAt, updated_at AS updatedAt
    FROM ideas WHERE user_id = ? ORDER BY updated_at DESC
  `).all(req.user.id);
  return res.json({ data });
});

app.get("/api/ideas/:id", requireAuthenticated, (req, res) => {
  if (!idPattern.test(req.params.id)) return res.status(404).json({ error: "Idea not found." });
  const idea = findIdeaByOwner.get(req.params.id, req.user.id);
  if (!idea) return res.status(404).json({ error: "Idea not found." });
  return res.json({ data: idea });
});

app.post("/api/ideas", requireAuthenticated, requireCsrf, (req, res) => {
  const { idea, details } = validateIdea(req.body);
  if (Object.keys(details).length) return sendValidation(res, details);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  database.prepare(`
    INSERT INTO ideas (id, user_id, title, category, status, description, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.user.id, idea.title, idea.category, idea.status, idea.description, now, now);
  return res.status(201).json({ data: findIdeaByOwner.get(id, req.user.id) });
});

app.put("/api/ideas/:id", requireAuthenticated, requireCsrf, (req, res) => {
  if (!idPattern.test(req.params.id)) return res.status(404).json({ error: "Idea not found." });
  const existing = findIdeaByOwner.get(req.params.id, req.user.id);
  if (!existing) return res.status(404).json({ error: "Idea not found." });
  const { idea, details } = validateIdea(req.body);
  if (Object.keys(details).length) return sendValidation(res, details);

  database.prepare(`
    UPDATE ideas SET title = ?, category = ?, status = ?, description = ?, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(idea.title, idea.category, idea.status, idea.description, new Date().toISOString(), req.params.id, req.user.id);
  return res.json({ data: findIdeaByOwner.get(req.params.id, req.user.id) });
});

app.delete("/api/ideas/:id", requireAuthenticated, requireCsrf, (req, res) => {
  if (!idPattern.test(req.params.id)) return res.status(404).json({ error: "Idea not found." });
  const result = database.prepare("DELETE FROM ideas WHERE id = ? AND user_id = ?").run(req.params.id, req.user.id);
  if (result.changes === 0) return res.status(404).json({ error: "Idea not found." });
  return res.status(204).end();
});

app.use("/api", (req, res) => res.status(404).json({ error: "API endpoint not found." }));

app.use((error, req, res, next) => {
  if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
    return res.status(400).json({ error: "Request body must contain valid JSON." });
  }
  if (error.type === "entity.too.large") return res.status(413).json({ error: "Request body is too large." });
  console.error(error);
  return res.status(500).json({ error: "The server could not complete the request." });
});

app.listen(port, () => {
  console.log(`Task 6 authenticated app is running at http://localhost:${port}`);
  if (!process.env.SESSION_SECRET) {
    console.warn("SESSION_SECRET is unset; a temporary key is being used and existing sessions will expire after restart.");
  }
});

function closeDatabase() {
  database.close();
}
process.on("SIGINT", () => { closeDatabase(); process.exit(0); });
process.on("SIGTERM", () => { closeDatabase(); process.exit(0); });
