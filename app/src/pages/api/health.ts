import type { APIRoute } from 'astro';
import { getDatabasePool } from '../../lib/db';

export const prerender = false;

export const GET: APIRoute = async () => {
  try {
    const pool = await getDatabasePool();
    await pool.request().query('SELECT 1');

    return Response.json({ status: 'ok', database: 'ok' });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unknown database error';
    console.error('Database health check failed:', message);

    return Response.json(
      { status: 'unavailable', database: 'unavailable' },
      { status: 503 }
    );
  }
};
