// Vercel serverless function. Serves the same /api and /auth routes the bot used to serve,
// but reads the data from the private GitHub repo that the bot pushes to.
const crypto = require('crypto');

const GH_API = process.env.GITHUB_API || 'https://api.github.com';
const TOKEN = process.env.GITHUB_TOKEN || '';
const REPO = process.env.DATA_REPO || '';
const FILE = process.env.DATA_PATH || 'snapshot.json';
const CLIENT_ID = process.env.CLIENT_ID || '';
const CLIENT_SECRET = process.env.CLIENT_SECRET || '';
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const LOGIN_ENABLED = Boolean(CLIENT_ID && CLIENT_SECRET && SESSION_SECRET);
const WEBHOOK_URL = process.env.SITE_WEBHOOK_URL || '';   // private channel webhook, read by the bot
const SITE_SECRET = process.env.SITE_SECRET || '';        // same value as SITE_SECRET in the bot
const ACTIONS_ENABLED = Boolean(WEBHOOK_URL && SITE_SECRET && LOGIN_ENABLED);

// ---------- snapshot (cached 60s per warm instance) ----------
let cache = { t: 0, data: null };
async function getSnapshot(fresh) {
    if (!fresh && cache.data && Date.now() - cache.t < 60 * 1000) return cache.data;
    const res = await fetch(`${GH_API}/repos/${REPO}/contents/${FILE}`, {
        headers: {
            Authorization: `Bearer ${TOKEN}`,
            Accept: 'application/vnd.github.raw+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'golden-store-site'
        }
    });
    if (!res.ok) {
        if (cache.data) return cache.data; // serve the last good copy if GitHub hiccups
        throw new Error(`GitHub ${res.status}`);
    }
    cache = { t: Date.now(), data: await res.json() };
    return cache.data;
}

// ---------- helpers ----------
function send(res, status, body, cacheControl) {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', cacheControl || 'no-store');
    res.end(JSON.stringify(body));
}
const PUBLIC_CACHE = 'public, s-maxage=60, stale-while-revalidate=300';

function parseCookies(req) {
    const out = {};
    for (const part of String(req.headers.cookie || '').split(';')) {
        const i = part.indexOf('=');
        if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    }
    return out;
}
function cookie(name, value, maxAgeSec) {
    return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}
function sign(payload) {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url')}`;
}
function verify(token) {
    if (!token || !token.includes('.') || !SESSION_SECRET) return null;
    const [body, sig] = token.split('.');
    const expected = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
        const data = JSON.parse(Buffer.from(body, 'base64url').toString());
        return data.exp > Date.now() ? data : null;
    } catch { return null; }
}
const getSession = (req) => verify(parseCookies(req).gdn_session);

function siteUrl(req) {
    if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, '');
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    return `https://${host}`;
}

function defaultSite(snap) {
    const r = snap.site?.rewards;
    if (!r) return null;
    return {
        daily: { nextAt: 0, available: true, streak: 0, nextAmount: r.daily.base },
        weekly: { nextAt: 0, available: true, amount: r.weekly.amount },
        sponsor: { left: r.sponsor.perDay, perDay: r.sponsor.perDay, amount: r.sponsor.amount },
        earned: 0, last: null
    };
}

function emptyRecord(snap) {
    const first = (snap.pricing?.inviteRewards || [])[0] || null;
    return {
        site: defaultSite(snap),
        inServer: false,
        roles: { seller: false, staff: false, mediator: false },
        coins: { balance: 0, rank: null, holders: snap.holders || 0 },
        xp: null,
        invites: {
            totalValid: 0, pointsAvailable: 0, pendingClaims: 0, redeemed: 0,
            nextTier: first ? { invites: first.invites, reward: first.reward, remaining: first.invites } : null
        },
        stores: []
    };
}

// ---------- Discord login ----------
async function handleAuth(req, res, action, url) {
    if (!LOGIN_ENABLED) {
        res.statusCode = 503;
        return res.end('Login is not configured (CLIENT_ID, CLIENT_SECRET, SESSION_SECRET).');
    }
    const redirectUri = `${siteUrl(req)}/auth/callback`;

    if (action === 'login') {
        const state = crypto.randomBytes(16).toString('hex');
        res.setHeader('Set-Cookie', cookie('gdn_state', state, 600));
        const q = new URLSearchParams({ client_id: CLIENT_ID, response_type: 'code', redirect_uri: redirectUri, scope: 'identify', state, prompt: 'none' });
        res.statusCode = 302;
        res.setHeader('Location', `https://discord.com/oauth2/authorize?${q}`);
        return res.end();
    }

    if (action === 'callback') {
        const code = url.searchParams.get('code');
        const state = url.searchParams.get('state');
        if (!code || !state || state !== parseCookies(req).gdn_state) {
            res.statusCode = 400;
            return res.end('Invalid login state. Try again.');
        }
        const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri: redirectUri })
        });
        if (!tokenRes.ok) { res.statusCode = 400; return res.end('Discord login failed.'); }
        const { access_token } = await tokenRes.json();
        const meRes = await fetch('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${access_token}` } });
        if (!meRes.ok) { res.statusCode = 400; return res.end('Discord login failed.'); }
        const me = await meRes.json();
        const avatar = me.avatar
            ? `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png?size=128`
            : 'https://cdn.discordapp.com/embed/avatars/0.png';
        const maxAge = 7 * 86400;
        res.setHeader('Set-Cookie', [
            cookie('gdn_state', '', 0),
            cookie('gdn_session', sign({ id: me.id, name: me.global_name || me.username, avatar, exp: Date.now() + maxAge * 1000 }), maxAge)
        ]);
        res.statusCode = 302;
        res.setHeader('Location', '/#/me');
        return res.end();
    }

    if (action === 'logout') {
        res.setHeader('Set-Cookie', cookie('gdn_session', '', 0));
        res.statusCode = 302;
        res.setHeader('Location', '/');
        return res.end();
    }

    res.statusCode = 404;
    return res.end('Not found');
}


// ---------- actions (rewards, transfer, spin) ----------
// The site never changes GDN itself. It signs a request and posts it to a private Discord channel;
// the bot reads it, checks everything again and applies it.
const recent = new Map(); // best-effort limiter per user (per warm instance)
function tooFast(userId) {
    const now = Date.now();
    const list = (recent.get(userId) || []).filter((t) => now - t < 60 * 1000);
    list.push(now);
    recent.set(userId, list);
    return list.length > 30;
}

async function readBody(req) {
    if (req.body !== undefined && req.body !== null) return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body;
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 10000) throw new Error('Body too large'); }
    return raw ? JSON.parse(raw) : {};
}

function sponsorToken(userId, sid, nonce, t0) {
    const body = Buffer.from(JSON.stringify({ u: userId, sid, n: nonce, t0 })).toString('base64url');
    return `${body}.${crypto.createHmac('sha256', SESSION_SECRET).update(`sponsor:${body}`).digest('base64url')}`;
}
function readSponsorToken(token) {
    if (typeof token !== 'string' || !token.includes('.')) return null;
    const [body, sig] = token.split('.');
    const expected = crypto.createHmac('sha256', SESSION_SECRET).update(`sponsor:${body}`).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try { return JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { return null; }
}

async function postToBot(userId, action, params, id) {
    const payload = { v: 1, id, u: userId, a: action, p: params, t: Date.now() };
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.createHmac('sha256', SITE_SECRET).update(body).digest('base64url');
    const res = await fetch(WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: `GDNSITE1.${body}.${sig}`, username: 'GDN Site', allowed_mentions: { parse: [] } })
    });
    if (!res.ok) throw new Error(`Webhook ${res.status}`);
}

async function handleAct(req, res) {
    if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
    if (!ACTIONS_ENABLED) return send(res, 503, { error: 'Rewards are not enabled yet.' });
    const session = getSession(req);
    if (!session) return send(res, 401, { error: 'Login required' });

    // CSRF: custom header + same-site origin
    if (req.headers['x-gdn'] !== '1') return send(res, 400, { error: 'Bad request' });
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== new URL(siteUrl(req)).host) return send(res, 403, { error: 'Bad origin' });
    if (tooFast(session.id)) return send(res, 429, { error: 'Slow down a little.' });

    let body;
    try { body = await readBody(req); } catch { return send(res, 400, { error: 'Bad JSON' }); }
    const action = String(body.action || '');
    const snap = await getSnapshot(false);
    const site = snap.site || {};

    if (action === 'daily' || action === 'weekly') {
        const id = crypto.randomUUID();
        await postToBot(session.id, action, {}, id);
        return send(res, 200, { ok: true, id });
    }

    if (action === 'sponsor_start') {
        const sponsors = site.sponsors || [];
        const sid = String(body.sid || '');
        if (!sponsors.some((s) => s.id === sid)) return send(res, 400, { error: 'Unknown sponsor' });
        const nonce = crypto.randomUUID();
        const t0 = Date.now();
        return send(res, 200, { ok: true, token: sponsorToken(session.id, sid, nonce, t0), minSeconds: site.rewards?.sponsor?.minSeconds || 15 });
    }

    if (action === 'sponsor') {
        const tk = readSponsorToken(body.token);
        if (!tk || tk.u !== session.id) return send(res, 400, { error: 'Invalid sponsor token' });
        const min = (site.rewards?.sponsor?.minSeconds || 15) * 1000;
        if (Date.now() - tk.t0 < min) return send(res, 400, { error: 'Keep watching until the timer ends.' });
        await postToBot(session.id, 'sponsor', { t0: tk.t0, sid: tk.sid }, tk.n);
        return send(res, 200, { ok: true, id: tk.n });
    }

    if (action === 'transfer') {
        const to = String(body.to || '').match(/\d{15,25}/)?.[0];
        const amount = Math.floor(Number(body.amount));
        if (!to || !(amount >= 1) || amount > 1e12) return send(res, 400, { error: 'Check the receiver ID and the amount.' });
        const id = crypto.randomUUID();
        await postToBot(session.id, 'transfer', { to, amount }, id);
        return send(res, 200, { ok: true, id });
    }

    if (action === 'spin') {
        const count = Number(body.count);
        if (!(site.spin?.options || []).some((o) => o.count === count)) return send(res, 400, { error: 'Invalid spin option' });
        const id = crypto.randomUUID();
        await postToBot(session.id, 'spin', { count }, id);
        return send(res, 200, { ok: true, id });
    }

    return send(res, 400, { error: 'Unknown action' });
}

// ---------- receiver lookup (name + avatar before sending GDN) ----------
async function handleUser(req, res, url) {
    const session = getSession(req);
    if (!session) return send(res, 401, { error: 'Login required' });
    const botToken = process.env.DISCORD_BOT_TOKEN;
    const guildId = process.env.GUILD_ID;
    if (!botToken || !guildId) return send(res, 503, { error: 'Receiver check is not set up yet.' });
    if (tooFast(session.id)) return send(res, 429, { error: 'Slow down a little.' });
    const id = url.searchParams.get('id') || '';
    if (!/^\d{15,25}$/.test(id)) return send(res, 400, { error: 'That is not a Discord user ID.' });
    if (id === session.id) return send(res, 400, { error: 'You cannot send GDN to yourself.' });
    const r = await fetch(`https://discord.com/api/v10/guilds/${guildId}/members/${id}`, { headers: { Authorization: `Bot ${botToken}` } });
    if (r.status === 404) return send(res, 404, { error: 'No member with this ID in the server.' });
    if (!r.ok) return send(res, 502, { error: 'Could not check this ID. Try again.' });
    const m = await r.json();
    if (m.user.bot) return send(res, 400, { error: 'You cannot send GDN to a bot.' });
    return send(res, 200, {
        id,
        name: m.nick || m.user.global_name || m.user.username,
        username: m.user.username,
        avatar: m.user.avatar ? `https://cdn.discordapp.com/avatars/${id}/${m.user.avatar}.png?size=128` : 'https://cdn.discordapp.com/embed/avatars/0.png'
    });
}

// ---------- entry ----------
module.exports = async function handler(req, res) {
    try {
        const url = new URL(req.url, 'http://localhost');
        let route = url.searchParams.get('route');
        let action = url.searchParams.get('action');
        if (!route) { // fall back to the real path if Vercel did not keep the rewrite query
            const parts = url.pathname.split('/').filter(Boolean);
            if (parts[0] === 'api') route = parts[1];
            else if (parts[0] === 'auth') { route = 'auth'; action = parts[1]; }
        }

        if (route === 'auth') return await handleAuth(req, res, action, url);

        if (route === 'session') {
            const s = getSession(req);
            return send(res, 200, { loginEnabled: LOGIN_ENABLED, actionsEnabled: ACTIONS_ENABLED, user: s ? { id: s.id, name: s.name, avatar: s.avatar } : null });
        }

        if (route === 'user') return await handleUser(req, res, url);

        if (!TOKEN || !REPO) return send(res, 503, { error: 'Site is not connected to the data repo yet' });
        let snap = await getSnapshot(false);

        if (route === 'act') return await handleAct(req, res);

        if (route === 'me') {
            const s = getSession(req);
            if (!s) return send(res, 401, { error: 'Login required' });
            if (url.searchParams.get('fresh') === '1') snap = await getSnapshot(true);
            return send(res, 200, { user: { id: s.id, name: s.name, avatar: s.avatar }, ...(snap.users?.[s.id] || emptyRecord(snap)) });
        }

        const publicRoutes = {
            overview: snap.overview, leaderboards: snap.leaderboards, scammers: snap.scammers,
            activity: snap.activity, team: snap.team, pricing: snap.pricing, rules: snap.rules,
            rewards: snap.site ? { ...snap.site.rewards, sponsors: snap.site.sponsors } : null,
            spin: snap.site?.spin || null
        };
        if (route in publicRoutes) return send(res, 200, publicRoutes[route], PUBLIC_CACHE);

        return send(res, 404, { error: 'Not found' });
    } catch (err) {
        console.error('handler error:', err);
        return send(res, 500, { error: 'Server error' });
    }
};
