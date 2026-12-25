import bcrypt from 'bcryptjs';
import type { AppConfig } from '../config.js';
import type { DbPool } from './pool.js';

export const DEMO_MATCH_ID = 'demo';

export async function seedDatabase(pool: DbPool, config: AppConfig): Promise<void> {
  const passwordHash = await bcrypt.hash(config.adminPassword, 10);

  await pool.query(
    `
    INSERT INTO users (email, name, password_hash, role)
    VALUES ($1, $2, $3, 'admin')
    ON CONFLICT (email) DO NOTHING
    `,
    [config.adminEmail, 'Admin', passwordHash],
  );

  await pool.query(
    `
    INSERT INTO matches (id, title, team_a, team_b, status, overs_per_innings, cycle_id, current_innings, current_over, last_seq, target)
    VALUES ($1, $2, $3, $4, 'live', $5, 1, 1, 1, 0, NULL)
    ON CONFLICT (id) DO NOTHING
    `,
    [
      DEMO_MATCH_ID,
      'India vs Australia (Live Demo)',
      'IND',
      'AUS',
      config.demoOversPerInnings,
    ],
  );
}
