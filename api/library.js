// Birdhouse Clock: who is studying in the Great Library just now.
// A clock says "my friend is here" every forty seconds and is told who else is. A friend that has said nothing for two
// minutes is gone. Kept: the animal, what it wears, how long it has left; and, for people who typed the same table word, its
// name, which only they are shown. No accounts, no messages, no addresses, nothing about what is being studied.
// It needs a small store (Redis, added to the website once, under Storage in Vercel). Without one it answers "not open".
const crypto = require('crypto');
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL, KEY = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const HERE = 'bhc:lib', STAY = 12e4, MOST = 400, word = /^[a-z0-9]{1,16}$/i;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
async function redis(cmds) {
  const r = await fetch(URL_.replace(/\/$/, '') + '/pipeline', { method: 'POST', headers: { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' }, body: JSON.stringify(cmds), signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error('store'); return (await r.json()).map(x => x.result);
}
const num = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(+v) || 0)), it = v => word.test(String(v || '')) ? String(v) : 'none';
const name = v => String(v || '').replace(/[^\p{L}\p{N} .'\u2019-]/gu, '').trim().slice(0, 14), table = v => String(v || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').slice(0, 24);
module.exports = async (req, res) => {
  res.setHeader('cache-control', 'no-store'); const on = !!(URL_ && KEY);
  if (req.method === 'GET') return res.status(200).json({ on });
  if (req.method !== 'POST') return res.status(405).json({ on });
  const from = req.headers.origin; if (from) { let h = ''; try { h = new URL(from).host; } catch (e) { } if (h !== req.headers.host) return res.status(403).json({ on }); }
  if (!on) return res.status(200).json({ on: false, here: [] });
  let b = req.body; try { if (typeof b === 'string') b = JSON.parse(b); } catch (e) { b = null; }
  if (!b || typeof b !== 'object' || !/^[0-9a-f]{32}$/.test(b.id)) return res.status(400).json({ on });
  const me = sha(b.id).slice(0, 8), t = Date.now();                              // others only ever see this short form, never the number itself
  try {
    if (b.bye) { await redis([['HDEL', HERE, me]]); return res.status(200).json({ on: true }); }
    if (b.wave) {
      if (!/^[0-9a-f]{8}$/.test(b.wave) || b.wave === me) return res.status(400).json({ on });
      const k = 'bhc:w:' + me, [n] = await redis([['INCR', k], ['EXPIRE', k, 60]]); if (n <= 6) await redis([['INCR', 'bhc:v:' + b.wave], ['EXPIRE', 'bhc:v:' + b.wave, 300]]);      // a few waves a minute is plenty
      return res.status(200).json({ on: true });
    }
    const tb = table(b.tbl), mine = { sp: it(b.sp), col: num(b.col, 0, 20), hat: it(b.hat), eye: it(b.eye), neck: it(b.neck), top: it(b.top), k: b.k === 'focus' ? 'focus' : 'break', left: num(b.left, 0, 7200), at: t, tb: tb ? sha('table ' + tb).slice(0, 16) : '', n: tb ? name(b.n) : '' };
    const [, all, waves] = await redis([['HSET', HERE, me, JSON.stringify(mine)], ['HGETALL', HERE], ['GETDEL', 'bhc:v:' + me]]);
    const here = [], gone = []; for (let i = 0; i < (all || []).length; i += 2) { let p; try { p = JSON.parse(all[i + 1]); } catch (e) { } if (!p || t - p.at > STAY || here.length > MOST) { gone.push(all[i]); continue; } if (all[i] !== me) here.push([all[i], p]); }
    if (gone.length) await redis([['HDEL', HERE, ...gone.slice(0, 200)]]);
    here.sort((x, y) => (y[1].tb && y[1].tb === mine.tb) - (x[1].tb && x[1].tb === mine.tb) || y[1].at - x[1].at);      // people at the same table first
    return res.status(200).json({ on: true, waves: +waves || 0, here: here.slice(0, 5).map(([id, p]) => ({ id, sp: p.sp, col: p.col, hat: p.hat, eye: p.eye, neck: p.neck, top: p.top, k: p.k, left: Math.max(0, p.left - Math.round((t - p.at) / 1000)), n: p.tb && p.tb === mine.tb ? p.n : '' })) });
  } catch (e) { return res.status(200).json({ on: true, here: [] }); }
};
