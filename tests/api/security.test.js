/**
 * Tests: who may read and change what. Each case is a hole that once existed.
 */
import { createHash, createHmac } from 'crypto';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { ObjectId } from 'mongodb';
import { connectToTestEnv, disconnectTestEnv, createUser, loginUser, authGet, authPost } from '../helpers/api-env.js';
import { clearAllCollections, createTestAccount, createTestArtifact, createTestArtifacts, createTestDailyChallenge } from '../helpers/seed.js';

let baseUrl, db, mongoClient, n = 0;

beforeAll(async () => { ({ baseUrl, db, mongoClient } = await connectToTestEnv()); });
afterAll(async () => { await disconnectTestEnv(mongoClient); });
beforeEach(async () => { await clearAllCollections(db); });

const player = async () => {
  n += 1;
  const user = await createUser(baseUrl, { email: `p${n}@test.com`, username: `player${n}` });
  const account = await db.collection('accounts').findOne({ username: `player${n}` });
  return { cookie: user.cookie, id: account._id.toString(), oid: account._id };
};
const admin = async () => {
  n += 1;
  const acc = await createTestAccount(db, { email: `a${n}@test.com`, username: `admin${n}`, role: 'Admin', status: 'Active' });
  return { cookie: (await loginUser(baseUrl, acc.username, acc.plainPassword)).cookie, id: acc._id.toString(), oid: acc._id };
};
const post = (path, body, cookie, headers = {}) => fetch(`${baseUrl}${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }), ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
const get = (path, cookie) => fetch(`${baseUrl}${path}`, { headers: cookie ? { Cookie: cookie } : {}, redirect: 'manual' });
const account = _id => db.collection('accounts').findOne({ _id });

describe('Accounts', () => {
  it('a player cannot promote themselves or set their own password hash', async () => {
    const p = await player();
    const before = await account(p.oid);
    await post('/api/accounts/edit', { _id: p.id, role: 'Admin', password: 'x', status: 'Vip', username: 'root', firstName: 'Al' }, p.cookie);
    const after = await account(p.oid);
    expect(after.firstName).toBe('Al');
    expect([after.role, after.password, after.username]).toEqual([before.role, before.password, before.username]);
  });

  it('a player cannot edit or delete someone else', async () => {
    const [p, victim] = [await player(), await player()];
    expect((await post('/api/accounts/edit', { _id: victim.id, email: 'evil@x.com' }, p.cookie)).status).toBe(403);
    expect((await post('/api/accounts/delete', { _id: victim.id }, p.cookie)).status).toBe(403);
    expect(await account(victim.oid)).toMatchObject({ email: `p${n}@test.com` });
  });

  it('operator objects never reach the database, even from an admin', async () => {
    const a = await admin();
    await db.collection('games').insertOne({ userId: 'someone' });
    expect((await post('/api/accounts/delete', { _id: { $ne: null } }, a.cookie)).status).toBe(400);
    expect((await post('/api/accounts/edit', { _id: a.id, firstName: { $gt: '' } }, a.cookie)).status).toBe(400);
    expect(await db.collection('games').countDocuments()).toBe(1);
  });

  it('password hashes are never returned, and players see only public fields of others', async () => {
    const [p, other, a] = [await player(), await player(), await admin()];
    expect((await get('/api/accounts', p.cookie)).status).toBe(403);
    const pub = (await authGet(baseUrl, `/api/accounts/${other.id}`, p.cookie)).data;
    expect(Object.keys(pub).sort()).toEqual(['_id', 'createdAt', 'role', 'status', 'username']);
    const own = (await authGet(baseUrl, `/api/accounts/${p.id}`, p.cookie)).data;
    expect(own.email).toBeTruthy();
    const list = (await authGet(baseUrl, '/api/accounts?filter={}&page=1&per_page=20', a.cookie)).data;
    expect(list.data.length).toBe(3);
    expect(JSON.stringify([own, pub, list])).not.toMatch(/password|\$2[aby]\$/);
  });

  it('an admin can change role and status, and it applies to live sessions', async () => {
    const [p, a] = [await player(), await admin()];
    expect((await (await post('/api/accounts/edit', { _id: p.id, status: 'Banned' }, a.cookie)).json()).success).toBe(true);
    expect((await get('/api/games/current', p.cookie)).status).toBe(401);
    expect((await (await post('/api/accounts/edit', { _id: a.id, role: 'Player' }, a.cookie)).json()).success).toBe(true);
    expect((await get('/api/accounts', a.cookie)).status).toBe(403);
  });

  it('an admin can delete an account with its games and favorites', async () => {
    const [p, a] = [await player(), await admin()];
    await db.collection('games').insertOne({ userId: p.id });
    await db.collection('favorites').insertOne({ userId: p.id, artifactId: 'x' });
    await post('/api/accounts/delete', { _id: p.id }, a.cookie);
    expect(await account(p.oid)).toBeNull();
    expect(await db.collection('games').countDocuments() + await db.collection('favorites').countDocuments()).toBe(0);
  });

  it('an admin can still log in as a player without a password', async () => {
    const [p, a] = [await player(), await admin()];
    const { username } = await account(p.oid);
    const res = await post('/api/login', { identifier: username }, a.cookie);
    expect((await res.json()).success).toBe(true);
    expect((await authGet(baseUrl, '/api/user', res.headers.get('set-cookie'))).data.username).toBe(username);
    expect((await post('/api/login', { identifier: username })).status).toBe(400);
  });

  it('admin-only pages reject players', async () => {
    const p = await player();
    for (const path of ['/api/accounts/stats', '/api/accounts/insights', '/api/platform/stats', '/api/lobbies', '/api/games/stats', '/api/goatcounter?args={}']) {
      expect([path, (await get(path, p.cookie)).status]).toEqual([path, 403]);
    }
  });
});

describe('Socket token', () => {
  it('is one per request, only for logged-in players, and stored as a hash', async () => {
    expect((await post('/api/socket-token', {})).status).toBe(401);
    const p = await player();
    const tokens = [];
    for (let i = 0; i < 2; i++) tokens.push((await (await post('/api/socket-token', {}, p.cookie)).json()).token);
    expect(new Set(tokens).size).toBe(2);
    const saved = await db.collection('socketTokens').find().toArray();
    expect(saved.map(t => t.userId)).toEqual([p.id, p.id]);
    expect(JSON.stringify(saved)).not.toContain(tokens[0]);
    expect(saved[0].expiresAt.getTime()).toBeGreaterThan(Date.now());
  });
});

describe('Games list', () => {
  it('players only ever see their own games', async () => {
    const [p, other, a] = [await player(), await player(), await admin()];
    await db.collection('games').insertMany([
      { userId: p.id, score: 1, startedAt: new Date() }, { userId: other.id, score: 2, startedAt: new Date() },
      { gameType: 'multiplayer', playerIds: [p.id, other.id], startedAt: new Date() },
      { gameType: 'multiplayer', playerIds: [other.id], startedAt: new Date() },
    ]);
    const total = async (filter, cookie) => (await authGet(baseUrl, `/api/games?filter=${JSON.stringify(filter)}&page=1&per_page=20`, cookie)).data.total;
    expect([await total({}, p.cookie), await total({ userId: other.id }, p.cookie), await total({ userId: p.id }, p.cookie), await total({}, a.cookie)]).toEqual([2, 0, 1, 4]);
  });

  it('public stats are served', async () => {
    await createTestArtifacts(db, 2);
    expect((await get('/api/artifacts/stats')).status).toBe(200);
  });
});

describe('Artifacts', () => {
  it('only admins can edit, and only moderation fields', async () => {
    const artifact = await createTestArtifact(db);
    const [p, a] = [await player(), await admin()];
    const path = `/api/artifacts/${artifact._id}/edit`;
    expect((await post(path, { problematic: true })).status).toBe(401);
    expect((await post(path, { problematic: true }, p.cookie)).status).toBe(403);
    expect((await post(path, { problematic: true, description: '<script>' }, a.cookie)).status).toBe(200);
    const saved = await db.collection('artifacts').findOne({ _id: artifact._id });
    expect(saved.problematic).toBe(true);
    expect(saved.description).toBeUndefined();
    expect((await post('/api/artifacts/new', {}, a.cookie)).status).toBe(404);
  });

  it('listing accepts normal filters and refuses code-running ones', async () => {
    await createTestArtifacts(db, 5);
    const q = (filter, extra = '') => get(`/api/artifacts?filter=${encodeURIComponent(JSON.stringify(filter))}${extra}`);
    const ok = await (await q({ name: { $regex: 'artifact', $options: 'i' }, startDateAfter: '-3000', isHighlight: true }, '&sort={"name":1}&page=1&per_page=2')).json();
    expect([ok.total, ok.data.length, ok.data[0].name]).toEqual([5, 2, 'Test Artifact 1']);
    const excluded = await (await q({ excludeId: ok.data[0]._id })).json();
    expect(excluded.total).toBe(4);
    expect((await (await q({ _id: ok.data[0]._id })).json()).total).toBe(1);
    expect((await q({ $where: 'sleep(1000)' })).status).toBe(400);
    expect((await q({ $or: [{ $expr: { $gt: [1, 0] } }] })).status).toBe(400);
    expect((await q({ name: { $regex: '(' } })).status).toBe(400);
    expect((await q({}, '&sort={"$x":{"$meta":1}}')).status).toBe(400);
    expect((await get('/api/artifacts?filter=nope')).status).toBe(400);
    expect((await get('/api/artifacts')).status).toBe(200);
  });

  it('favorites list only yours, once each', async () => {
    const [x, y] = await createTestArtifacts(db, 2);
    const p = await player();
    await post('/api/artifacts/favorites/new', { id: x._id.toString() }, p.cookie);
    await post('/api/artifacts/favorites/new', { id: x._id.toString() }, p.cookie);
    const { data } = await authGet(baseUrl, '/api/artifacts/favorites?filter={}&page=1&per_page=20', p.cookie);
    expect([data.total, data.data.length, data.data[0]._id]).toEqual([1, 1, x._id.toString()]);
    expect(await db.collection('favorites').countDocuments()).toBe(1);
    expect(y).toBeTruthy();
  });
});

describe('Password reset', () => {
  const seedToken = async (oid, expiresAt = new Date(Date.now() + 60000)) => {
    const token = 'a'.repeat(63) + (n % 10);
    await db.collection('passwordResetTokens').insertOne({ _id: createHash('sha256').update(token).digest('hex'), userId: oid, expiresAt });
    return token;
  };

  it('works once, then the link and old sessions are dead', async () => {
    const p = await player();
    const token = await seedToken(p.oid);
    const body = { id: p.id, token, newPassword: 'BrandNew1!' };
    expect((await (await post('/api/new-password', body)).json()).success).toBe(true);
    expect((await (await post('/api/new-password', body)).json()).success).toBe(false);
    expect((await authGet(baseUrl, '/api/user', p.cookie)).data.isLoggedIn).toBe(false);
    const { username } = await account(p.oid);
    const login = await loginUser(baseUrl, username, 'BrandNew1!');
    expect((await authGet(baseUrl, '/api/user', login.cookie)).data.isLoggedIn).toBe(true);
  });

  it('refuses expired tokens, other accounts, the old derived token and objects', async () => {
    const [p, other] = [await player(), await player()];
    const good = await seedToken(p.oid);
    const old = createHash('sha1').update(p.id + 'test-jwt-secret-for-testing-only').digest('hex');
    for (const body of [{ id: other.id, token: good }, { id: p.id, token: old }, { id: p.id, token: { $ne: null } }, { id: { $ne: null }, token: good }]) {
      expect((await (await post('/api/new-password', { ...body, newPassword: 'BrandNew1!' })).json()).success).toBe(false);
    }
    await db.collection('passwordResetTokens').updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await (await post('/api/new-password', { id: p.id, token: good, newPassword: 'BrandNew1!' })).json()).success).toBe(false);
  });

  it('treats the email as text, not a pattern', async () => {
    await player();
    expect((await (await post('/api/reset-password-email', { email: '.*' })).json()).success).toBe(false);
    expect(await db.collection('passwordResetTokens').countDocuments()).toBe(0);
  });
});

describe('Login limits', () => {
  it('slows down password guessing from one address', async () => {
    const headers = { 'X-Forwarded-For': '203.0.113.9' };
    let last;
    for (let i = 0; i < 31; i++) last = await post('/api/login', { identifier: 'nobody', password: 'x' }, null, headers);
    expect((await last.json()).message).toContain('Too many');
    expect((await (await post('/api/login', { identifier: 'nobody', password: 'x' }, null, { 'X-Forwarded-For': '203.0.113.10' })).json()).message).not.toContain('Too many');
  });

  it('a stranger guessing passwords cannot lock the owner out', async () => {
    const p = await player();
    const { username } = await account(p.oid);
    const guess = ip => post('/api/login', { identifier: username, password: 'wrong' }, null, { 'X-Forwarded-For': ip });
    for (let i = 0; i < 10; i++) await guess('2001:db8:1:2::' + i);
    expect((await (await guess('2001:db8:1:2:ffff::1')).json()).message).toContain('Too many'); // same /64
    expect((await loginUser(baseUrl, username, 'TestPass123!')).body.success).toBe(true);
  });
});

describe('Stripe webhook', () => {
  const event = JSON.stringify({ id: 'evt_1', object: 'event', type: 'checkout.session.completed', data: { object: { customer: 'cus_1', customer_email: 'pay@test.com', metadata: { plan: 'gold' } } } });

  it('ignores unsigned events and accepts signed ones', async () => {
    await db.collection('accounts').insertOne({ email: 'pay@test.com' });
    expect((await post('/api/subscriptions/webhook', event)).status).toBe(400);
    expect((await db.collection('accounts').findOne({ email: 'pay@test.com' })).subscription).toBeUndefined();
    const t = Math.floor(Date.now() / 1000);
    const sig = createHmac('sha256', 'whsec_test').update(`${t}.${event}`).digest('hex');
    expect((await post('/api/subscriptions/webhook', event, null, { 'Stripe-Signature': `t=${t},v1=${sig}` })).status).toBe(200);
    expect((await db.collection('accounts').findOne({ email: 'pay@test.com' })).subscription.plan).toBe('gold');
  });
});

describe('Scores', () => {
  const round = (i, id, points = 100) => ({ round: i, artifactId: String(id), guessed: true, selectedCountry: 'Egypt', selectedDate: 0, datePoints: points, countryPoints: points, points: points * 2 });

  it('personal scores are rebuilt from the rounds and capped', async () => {
    await createTestArtifacts(db, 6);
    const p = await player();
    const { data: game } = await authGet(baseUrl, '/api/games/current', p.cookie);
    const id = game.roundData[0].artifactId;
    await post('/api/games/edit', { ...game, score: 999999, userId: 'x', roundData: [round(1, id, 5000)], ongoing: false }, p.cookie);
    const saved = await db.collection('games').findOne({ _id: new ObjectId(game._id) });
    expect([saved.score, saved.userId, saved.ongoing]).toEqual([200, p.id, false]);
    expect((await post('/api/games/edit', { _id: game._id, roundData: Array.from({ length: 6 }, (_, i) => round(i + 1, id)) }, p.cookie)).status).toBe(400);
  });

  it('a daily run cannot be replayed, swapped or finished early', async () => {
    const artifacts = await createTestArtifacts(db, 4);
    const ids = artifacts.map(a => a._id.toString());
    await createTestDailyChallenge(db, ids.slice(0, 3));
    const p = await player();
    const { data: { game } } = await authGet(baseUrl, '/api/daily/current', p.cookie);
    const save = body => post('/api/daily/edit', { _id: game._id, ...body }, p.cookie);
    const stored = () => db.collection('dailyGames').findOne({ _id: new ObjectId(game._id) });

    expect((await save({ roundData: [round(1, ids[3])] })).status).toBe(400);
    await save({ roundData: [round(1, ids[0], 10)], completed: true, score: 600 });
    expect(await stored()).toMatchObject({ score: 20, completed: false });
    await save({ roundData: [round(1, ids[0], 100), round(2, ids[1], 50), round(3, ids[2], 50)], completed: true });
    expect(await stored()).toMatchObject({ score: 220, completed: true });
    await save({ roundData: [round(1, ids[0])], completed: false });
    expect(await stored()).toMatchObject({ score: 220, completed: true });
  });

  it('claiming a run needs a real id, not an operator', async () => {
    const dateKey = new Date().toISOString().slice(0, 10);
    await db.collection('dailyGames').insertOne({ anonymousId: 'victim-anon', dateKey, score: 500, completed: true });
    const p = await player();
    expect((await post('/api/daily/claim', { dateKey, anonymousId: { $ne: null } }, p.cookie)).status).toBe(400);
    expect((await post('/api/daily/claim', { dateKey, anonymousId: 'victim-anon' }, p.cookie)).status).toBe(200);
  });

  it('challenge scores must be possible', async () => {
    const ids = (await createTestArtifacts(db, 3)).map(a => a._id);
    const { dateKey } = await createTestDailyChallenge(db, ids);
    expect((await post('/api/challenges/create', { dateKey, score: 9999, username: 'x' })).status).toBe(400);
    expect((await post('/api/challenges/create', { dateKey: { $ne: '' }, score: 1 })).status).toBe(400);
  });

  it('keeps a guest game on signup, without trusting its total', async () => {
    const [a] = await createTestArtifacts(db, 1);
    const user = await createUser(baseUrl, { email: 'g@test.com', username: 'guesty', game: { round: 1, rounds: 99, score: 99999, mode: 'Classic', startedAt: new Date(), roundData: [{ ...round(1, a._id, 40), artifact: { name: 'x' } }] } });
    expect(user.body.success).toBe(true);
    const game = await db.collection('games').findOne({});
    expect(game).toMatchObject({ score: 80, rounds: 5, mode: 'Classic', ongoing: true });
    expect(game.roundData[0].artifact).toBeUndefined();
  });
});

describe('Outside input', () => {
  it('analytics keeps only short plain values', async () => {
    const headers = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36' };
    expect((await post('/api/analytics/event', { type: { $ne: 1 } }, null, headers)).status).toBe(400);
    await post('/api/analytics/event', { type: 'game_started', path: 'x'.repeat(5000), gameId: { a: 1 }, junk: 'y' }, null, headers);
    const [event] = await db.collection('analyticsEvents').find().toArray();
    expect([event.path.length, event.gameId, event.junk]).toEqual([300, undefined, undefined]);
  });

  it('bot visits are tallied for the dashboard but not stored', async () => {
    const bot = { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' };
    for (let i = 0; i < 3; i++) await post('/api/analytics/event', { type: 'pageview', path: '/', anonymousId: `bot-${i}` }, null, bot);
    expect(await db.collection('analyticsEvents').countDocuments()).toBe(0);
    const { data } = await authGet(baseUrl, '/api/analytics/report?type=overview&period=30d', (await admin()).cookie);
    expect([data.botViews, data.totalViews]).toEqual([3, 0]);
  });

  it('image proxy only touches museum hosts', async () => {
    for (const url of ['http://127.0.0.1:7780/', 'https://ids.si.edu:8080/x', 'https://ids.si.edu.evil.com/x', 'https://x@127.0.0.1/', 'file:///etc/passwd']) {
      expect((await get(`/api/img?url=${encodeURIComponent(url)}`)).status).toBe(400);
    }
  });

  it('social cards render a PNG without fetching private addresses', async () => {
    for (const path of ['site?tease=', 'daily?score=5&tease=', 'artifact?name=A&img=']) {
      const res = await get(`/api/og/${path}${encodeURIComponent('http://127.0.0.1:1/x.png')}`);
      expect(res.status).toBe(200);
      const png = Buffer.from(await res.arrayBuffer());
      expect(png.subarray(1, 4).toString()).toBe('PNG');
    }
  });

  it('pages carry security headers', async () => {
    const { headers } = await get('/robots.txt');
    expect(headers.get('content-security-policy')).toContain("frame-ancestors 'self' https://protocodex.com");
    expect(headers.get('x-content-type-options')).toBe('nosniff');
  });
});
