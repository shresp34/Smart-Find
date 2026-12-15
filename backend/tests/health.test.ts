import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

describe('Phase 1 Backend Foundation', () => {
  const app = createApp();

  it('GET /api/v1/health returns structured health response', async () => {
    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.service).toBe('smartfind-backend');
    expect(['ok', 'degraded']).toContain(res.body.data.status);
    expect(res.body.data.dependencies).toHaveProperty('database');
    expect(res.body.data.dependencies).toHaveProperty('aiService');
  });

  it('returns standardized 404 envelope for unknown routes', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: 'NOT_FOUND',
        message: 'Endpoint not found',
      },
    });
  });
});

