/**
 * Vitest global setup — starts MongoMemoryServer + Next.js dev server ONCE
 * for the entire API test run.
 *
 * Uses `next dev` with sequential route warmup. The warmup compiles each API
 * route once so individual tests don't hit cold-compilation timeouts.
 * After warmup, the server idles at ~90MB / <1% CPU.
 */

import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '../..');
const TEST_PORT = Number(process.env.TEST_PORT) || 3099;
const TEST_DB = 'ag_test';

let mongod, mongoClient, nextProcess;

export async function setup() {
  // A server left over from an earlier run would answer with the wrong database
  if (await fetch(`http://localhost:${TEST_PORT}/robots.txt`).then(() => true, () => false)) {
    throw new Error(`Port ${TEST_PORT} is already in use. Stop that server or set TEST_PORT.`);
  }
  try {
    const fs = await import('fs');
    fs.rmSync(path.resolve(APP_DIR, `.next-test-${TEST_PORT}/dev/lock`), { force: true });
  } catch {}

  mongod = await MongoMemoryServer.create();
  const mongoUri = mongod.getUri();

  mongoClient = new MongoClient(mongoUri);
  await mongoClient.connect();

  const env = {
    ...process.env,
    MONGODB_URI: mongoUri,
    MONGODB_DATABASE: TEST_DB,
    SESSION_PASSWORD: 'test-session-password-that-is-at-least-32-chars!!',
    SECRET: 'test-jwt-secret-for-testing-only',
    DOMAIN: `http://localhost:${TEST_PORT}`,
    STRIPE_LIVE_SECRET_KEY: 'sk_test_fake',
    STRIPE_WEBHOOK_SECRET: 'whsec_test',
    MAILJET_USER: 'fake',
    MAILJET_PASSWORD: 'fake',
    NODE_ENV: 'development',
    NEXT_DIST_DIR: `.next-test-${TEST_PORT}`,
    TEST_PORT: String(TEST_PORT),
  };

  // TEST_BUILD=<dir> tests an existing production build (NEXT_DIST_DIR=<dir>
  // next build). It needs no warmup and can be shared by parallel shards.
  const build = process.env.TEST_BUILD;
  if (build) Object.assign(env, { NODE_ENV: 'production', NEXT_DIST_DIR: build });

  nextProcess = spawn('npx', ['next', build ? 'start' : 'dev', '-p', String(TEST_PORT)], {
    cwd: APP_DIR,
    env,
    detached: true, // own process group, so teardown can stop npx and next together
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  // Drain stdout/stderr to prevent pipe buffer deadlock
  nextProcess.stdout.on('data', () => {});
  nextProcess.stderr.on('data', () => {});

  console.log('[test-setup] Waiting for Next.js dev server...');
  await waitForServer(`http://localhost:${TEST_PORT}`, 60000);
  console.log('[test-setup] Server ready. Warming routes...');

  // Warm up routes sequentially so individual tests don't timeout on compilation
  const baseUrl = `http://localhost:${TEST_PORT}`;
  const warmupRoutes = [
    ['/api/user', 'GET'],
    ['/api/signup', 'POST'],
    ['/api/login', 'POST'],
    ['/api/logout', 'POST'],
    ['/api/artifacts/random', 'GET'],
    ['/api/daily/current', 'GET'],
    ['/api/daily/edit', 'POST'],
    ['/api/daily/artifact?id=000000000000000000000000', 'GET'],
    ['/api/daily/leaderboard', 'GET'],
    ['/api/games/current', 'GET'],
    ['/api/games/edit', 'POST'],
    ['/api/games/highscores', 'GET'],
    ['/api/challenges/create', 'POST'],
    ['/api/challenges/000000000000000000000000', 'GET'],
    ['/api/accounts/edit', 'POST'],
    ['/api/analytics/event', 'POST'],
  ];

  for (const [route, method] of build ? [] : warmupRoutes) {
    try {
      await fetch(`${baseUrl}${route}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'POST' ? '{}' : undefined,
        signal: AbortSignal.timeout(20000),
      });
    } catch {}
  }

  console.log('[test-setup] Warmup complete. Running tests...');

  // Write connection info for test workers
  const fs = await import('fs');
  fs.writeFileSync(
    path.resolve(__dirname, `../.test-env.${TEST_PORT}.json`),
    JSON.stringify({ baseUrl, mongoUri, dbName: TEST_DB })
  );
}

export async function teardown() {
  // Kill the Next.js process tree (not just the parent)
  if (nextProcess?.pid) {
    try { process.kill(-nextProcess.pid, 'SIGKILL'); } catch {}
  }
  if (mongoClient) {
    try { await mongoClient.close(); } catch {}
  }
  if (mongod) {
    try { await mongod.stop(); } catch {}
  }
}

async function waitForServer(url, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { redirect: 'manual' });
      if (res.status < 500) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Server at ${url} did not start within ${timeoutMs}ms`);
}
