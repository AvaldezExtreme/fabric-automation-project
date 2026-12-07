// ============================================
// Authentication Service
// Version: V2612071
// Purpose: JWT token generation, validation, and user authentication
// Hardened 2026-12-07: fail-closed production config, bcrypt for the admin
// password, HS256 pinned, no default admin password in production.
// ============================================

import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { query, logActivity } from './db.js';

const IS_PROD = process.env.NODE_ENV === 'production';
const BCRYPT_ROUNDS = 12;

class AuthService {
  constructor() {
    const configured = process.env.JWT_SECRET;
    if (configured && configured.length >= 32) {
      this.jwtSecret = configured;
    } else if (IS_PROD) {
      // Never fall back to a public default in production. A random per-start
      // secret means every session ends on restart - safe, but annoying.
      this.jwtSecret = crypto.randomBytes(48).toString('hex');
      console.error('✗ JWT_SECRET is missing or shorter than 32 characters. Using a random per-start secret: everyone must sign in again after each restart. Set JWT_SECRET in Railway.');
    } else {
      this.jwtSecret = configured || crypto.randomBytes(32).toString('hex');
      if (!configured) console.warn('⚠️  JWT_SECRET not set - using a random secret for this dev session only.');
    }
    this.jwtExpiry = process.env.JWT_EXPIRY || '24h';
    this.users = this.parseUsers();
    // Dummy hash so unknown usernames cost the same time as wrong passwords
    this.dummyHash = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), BCRYPT_ROUNDS);
  }

  // Admin accounts come from the VALID_USERS env var.
  // Format: "username:password|username:password"
  // Passwords are bcrypt-hashed once at startup; the plain text is not kept.
  parseUsers() {
    const usersEnv = process.env.VALID_USERS || (IS_PROD ? '' : 'admin:changeme');
    if (IS_PROD && !process.env.VALID_USERS) {
      console.error('✗ VALID_USERS is not set - no admin login is possible until it is set in Railway.');
    }
    const userMap = new Map();

    usersEnv.split('|').forEach(pair => {
      const idx = pair.indexOf(':');
      if (idx < 1) return;
      const username = pair.slice(0, idx).trim();
      const password = pair.slice(idx + 1).trim();
      if (username && password) {
        userMap.set(username, {
          username,
          passwordHash: bcrypt.hashSync(password, BCRYPT_ROUNDS),
          // VALID_USERS accounts are the tool owner's - the only admins.
          // Customer accounts live in the DB with role 'customer'.
          role: 'admin'
        });
      }
    });

    return userMap;
  }

  // Authenticate: env admin first, then DB customer accounts
  // record=false: just verify the password (e.g. change-password), no
  // last-login update and no 'login' entry in the activity log
  async authenticate(username, password, { record = true } = {}) {
    if (!username || !password) {
      throw new Error('Username and password required');
    }
    if (typeof password !== 'string' || password.length > 256) {
      throw new Error('Invalid credentials');
    }
    const name = username.trim();

    const admin = this.users.get(name);
    if (admin) {
      const ok = await bcrypt.compare(password, admin.passwordHash);
      if (!ok) throw new Error('Invalid credentials');
      return { username: admin.username, role: admin.role, email: `${admin.username}@extremenetworks.com` };
    }

    let row = null;
    try {
      const r = await query('SELECT id, username, org, password_hash, role, enabled FROM face_users WHERE LOWER(username) = LOWER($1)', [name]);
      row = r.rows[0];
    } catch (err) {
      if (err.message !== 'ACCOUNTS_DB_UNAVAILABLE') console.error('login lookup failed:', err.message);
    }
    if (!row) {
      await bcrypt.compare(password, this.dummyHash); // equalise timing
      throw new Error('Invalid credentials');
    }
    if (!(await bcrypt.compare(password, row.password_hash))) throw new Error('Invalid credentials');
    if (!row.enabled) throw new Error('This account has been disabled - contact your Extreme Networks SE');

    if (record) {
      await query('UPDATE face_users SET last_login_at = NOW() WHERE id = $1', [row.id]);
      await logActivity(row.username, 'login', row.org);
    }
    return { username: row.username, role: row.role, org: row.org, email: '' };
  }

  // Customer passwords: bcrypt
  async hashCustomerPassword(password) {
    return bcrypt.hash(password, BCRYPT_ROUNDS);
  }

  // Generate JWT token
  generateToken(userData) {
    return jwt.sign(
      {
        username: userData.username,
        role: userData.role,
        org: userData.org,
        email: userData.email,
        iat: Math.floor(Date.now() / 1000)
      },
      this.jwtSecret,
      { expiresIn: this.jwtExpiry, algorithm: 'HS256' }
    );
  }

  // Verify and decode JWT token (algorithm pinned: rejects 'none' and others)
  verifyToken(token) {
    try {
      return jwt.verify(token, this.jwtSecret, { algorithms: ['HS256'] });
    } catch (error) {
      throw new Error(`Token verification failed: ${error.message}`);
    }
  }

  // Extract token from Authorization header
  extractToken(authHeader) {
    if (!authHeader) {
      throw new Error('No authorization header');
    }

    const parts = authHeader.split(' ');
    if (parts.length !== 2 || parts[0] !== 'Bearer') {
      throw new Error('Invalid authorization header format');
    }

    return parts[1];
  }

  // Validate token and return user data
  validateToken(authHeader) {
    const token = this.extractToken(authHeader);
    return this.verifyToken(token);
  }
}

export default new AuthService();
