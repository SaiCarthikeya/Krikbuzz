import { Router } from 'express';
import bcrypt from 'bcryptjs';
import type { AuthResponse, AuthUser, MeResponse, UserRole } from '@krikbuzz/shared';
import type { DbPool } from '../db/pool.js';
import { createRequireAuth, signAuthToken } from '../middleware/auth.js';

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: UserRole;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function mapUser(row: Omit<UserRow, 'password_hash'>): AuthUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
  };
}

export function createAuthRouter(pool: DbPool, jwtSecret: string): Router {
  const router = Router();
  const requireAuth = createRequireAuth(jwtSecret);

  router.post('/signup', async (req, res, next) => {
    try {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';

      if (!email || !EMAIL_RE.test(email)) {
        res.status(400).json({ error: 'A valid email address is required' });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({ error: 'Password must be at least 6 characters' });
        return;
      }
      if (!name) {
        res.status(400).json({ error: 'Name is required' });
        return;
      }

      // SECURITY: Always hardcode role = 'fan', ignoring any client-supplied role.
      const passwordHash = await bcrypt.hash(password, 10);
      const insertRes = await pool.query<Omit<UserRow, 'password_hash'>>(
        `
        INSERT INTO users (email, name, password_hash, role)
        VALUES ($1, $2, $3, 'fan')
        RETURNING id, email, name, role
        `,
        [email, name, passwordHash],
      );

      const user = mapUser(insertRes.rows[0]);
      const token = signAuthToken(user, jwtSecret);
      const body: AuthResponse = { token, user };
      res.status(201).json(body);
    } catch (err) {
      const pgErr = err as { code?: string };
      if (pgErr?.code === '23505') {
        res.status(409).json({ error: 'An account with this email already exists' });
        return;
      }
      next(err);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!email || !password) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      const result = await pool.query<UserRow>(
        `
        SELECT id, email, name, password_hash, role
        FROM users
        WHERE email = $1
        `,
        [email],
      );

      if (result.rowCount === 0) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      const row = result.rows[0];
      const matches = await bcrypt.compare(password, row.password_hash);
      if (!matches) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      const user = mapUser(row);
      const token = signAuthToken(user, jwtSecret);
      const body: AuthResponse = { token, user };
      res.status(200).json(body);
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireAuth, async (req, res, next) => {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }

      const result = await pool.query<Omit<UserRow, 'password_hash'>>(
        'SELECT id, email, name, role FROM users WHERE id = $1',
        [userId],
      );

      if (result.rowCount === 0) {
        res.status(401).json({ error: 'User not found' });
        return;
      }

      const body: MeResponse = { user: mapUser(result.rows[0]) };
      res.status(200).json(body);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
