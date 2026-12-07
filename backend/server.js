import 'dotenv/config.js';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import uploadRoutes from './routes/upload.js';
import generateRoutes from './routes/generate.js';
import authRoutes from './routes/auth.js';
import validateRoutes from './routes/validate.js';
import templateRoutes from './routes/template.js';
import { authMiddleware } from './middleware/authMiddleware.js';
import { joinRouter, accountRouter, adminRouter } from './routes/accounts.js';
import { dbReady } from './services/db.js';

const app = express();
const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3001;
const NODE_ENV = process.env.NODE_ENV || 'development';

// Railway's edge proxy reaches the container over IPv6; trust its X-Forwarded-For
app.set('trust proxy', 1);

// ===== SECURITY MIDDLEWARE =====
// (Static files are served AFTER helmet below, so every page gets the headers.)
// Helmet for security headers
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      // No inline scripts. One exception, pinned to the exact file: JSZip, which
      // Export.jsx loads on demand to build the download package.
      scriptSrc: ["'self'", 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'], // React style props need unsafe-inline; DM Sans from Google Fonts
      fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:', 'https:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],            // nobody can frame FACE (clickjacking)
      baseUri: ["'self'"],
      formAction: ["'self'"]
    }
  },
  referrerPolicy: { policy: 'no-referrer' }
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000'), // 15 min default
  max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS || '100'),
  message: 'Too many requests from this IP, please try again later.',
  standardHeaders: true, // Return rate limit info in RateLimit-* headers
  legacyHeaders: false // Disable X-RateLimit-* headers
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // 5 attempts per windowMs
  message: 'Too many login attempts, please try again later.',
  skipSuccessfulRequests: true // Don't count successful requests
});

// Admin console: tighter cap (it is only used by the admin)
const adminLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 300, standardHeaders: true, legacyHeaders: false });

// API only: a single page load fetches ~20 static files (JS, CSS, icons), and
// a school behind one NAT address shares the budget - counting those would
// break the app with 429s. Login, join and admin keep their own limiters.
app.use('/api', limiter);

// ===== CORS CONFIGURATION =====
const corsOrigin = process.env.CORS_ORIGIN || 'http://localhost:3000';
app.use(cors({
  origin: corsOrigin,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

// ===== BODY PARSING MIDDLEWARE =====
const maxFileSize = process.env.MAX_FILE_SIZE || '10485760'; // 10MB default
app.use(express.json({ limit: maxFileSize }));
app.use(express.urlencoded({ limit: maxFileSize, extended: true }));

// ===== REQUEST LOGGING MIDDLEWARE =====
app.use((req, res, next) => {
  const timestamp = new Date().toISOString();
  const method = req.method;
  const path = req.path;
  const ip = req.ip;

  // Log request (no sensitive data)
  if (NODE_ENV !== 'production' || path.includes('/api/')) {
    console.log(`[${timestamp}] ${method} ${path} - ${ip}`);
  }

  next();
});

// Serve frontend static files in production (after helmet + rate limit)
if (NODE_ENV === 'production') {
  const frontendDist = join(__dirname, '../frontend/dist');
  app.use(express.static(frontendDist, { dotfiles: 'ignore', index: 'index.html' }));
}

// ===== PUBLIC ROUTES (NO AUTH REQUIRED) =====
// The strict limiter counts login attempts only - logout/verify with a stale
// token (e.g. after a restart) must not lock people out of signing in
app.use('/api/auth/login', loginLimiter);
app.use('/api/auth', authRoutes);

// Invite links (public, but tokens are single-use + rate limited)
const joinLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false });
app.use('/api/join', joinLimiter, joinRouter);
app.use('/api/account', accountRouter);
// Admin-only: every route inside adminRouter requires role 'admin'
app.use('/api/admin', adminLimiter, adminRouter);
dbReady();

// Health check (public)
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    environment: NODE_ENV
  });
});

// Validator status (public)
app.get('/api/validate/status', (req, res) => {
  res.json({
    status: 'ready',
    validator: 'Fabric Configuration Validator',
    version: 'V2608173',
    timestamp: new Date().toISOString()
  });
});

// ===== PROTECTED ROUTES (AUTH REQUIRED) =====
app.use('/api/upload', authMiddleware, uploadRoutes);
app.use('/api/generate', authMiddleware, generateRoutes);
app.use('/api/validate', authMiddleware, validateRoutes);
app.use('/api/template', authMiddleware, templateRoutes);

// ===== SPA FALLBACK (AFTER ALL API ROUTES) =====
if (NODE_ENV === 'production') {
  const frontendDist = join(__dirname, '../frontend/dist');
  app.get('*', (req, res, next) => {
    if (!req.path.startsWith('/api') && !req.path.includes('.')) {
      res.sendFile(join(frontendDist, 'index.html'), (err) => {
        if (err) next(err);
      });
    } else {
      next();
    }
  });
}

// ===== ERROR HANDLING MIDDLEWARE =====
app.use((err, req, res, next) => {
  const timestamp = new Date().toISOString();
  const errorId = Math.random().toString(36).substring(7);

  // Log detailed error (server-side only)
  console.error(`[${timestamp}] Error ID: ${errorId}`, err);

  // Generic error response to client (no stack traces, no internal messages on 5xx)
  const status = err.status || 500;
  res.status(status).json({
    error: status >= 500 ? 'Internal server error' : (err.expose ? err.message : 'Request could not be processed'),
    code: status >= 500 ? 'INTERNAL_ERROR' : (err.code || 'BAD_REQUEST'),
    errorId, // For support/debugging without exposing details
    timestamp
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    error: 'Not found',
    code: 'NOT_FOUND',
    path: req.path,
    timestamp: new Date().toISOString()
  });
});

// ===== START SERVER =====
// No host argument: binds dual-stack (IPv4 + IPv6). Railway requires IPv6.
const server = app.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════════════════════════════╗
║     Network Configuration Automation Tool - Backend v2       ║
╠══════════════════════════════════════════════════════════════╣
║ Version:          V2608201                                   ║
║ Status:           ✓ Running                                   ║
║ Listening on:     port ${PORT} (all interfaces, IPv4+IPv6)   ║
║ Environment:      ${NODE_ENV}                                 ║
║ Authentication:   ✓ Enabled (JWT)                            ║
║ Security:         ✓ Helmet + Rate Limiting                   ║
║ CORS Origin:      ${corsOrigin}                              ║
╚══════════════════════════════════════════════════════════════╝
  `);

  if (NODE_ENV === 'development') {
    console.log('🔐 Login: POST http://localhost:3001/api/auth/login');
    console.log('   Credentials defined in .env VALID_USERS');
  }
});

server.on('error', (err) => {
  console.error('Server error:', err);
  process.exit(1);
});
