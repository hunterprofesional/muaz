const crypto = require('crypto');
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

async function db(...cmd) {
  const r = await fetch(URL_, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
const same = (a, b) => {
  const h = s => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};
const load = async () => JSON.parse(await db('GET', 'site')) ||
  { title: 'Oyun Salonu', text: 'Bir oyun seç, logosuna bas ve oynamaya başla.', color: '#ffcb2e', games: [] };

module.exports = async (req, res) => {
  try {
    if (!URL_ || !TOKEN) return res.status(500).json({ error: 'Veritabanı bağlı değil (Upstash Redis ekle).' });

    if (req.method === 'GET') {
      if (req.query.img) {
        const data = await db('GET', 'img:' + req.query.img);
        if (!data) return res.status(404).end();
        res.setHeader('Content-Type', 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        return res.send(Buffer.from(data, 'base64'));
      }
      res.setHeader('Cache-Control', 'no-store');
      return res.json(await load());
    }
    if (req.method !== 'POST') return res.status(405).end();

    const { user, pass, action, data = {} } = req.body || {};
    const { ADMIN_USER, ADMIN_PASS } = process.env;
    if (!ADMIN_USER || !ADMIN_PASS) return res.status(500).json({ error: 'ADMIN_USER ve ADMIN_PASS ayarlanmamış.' });

    const failKey = 'fail:' + String(req.headers['x-forwarded-for'] || '').split(',')[0];
    if (Number(await db('GET', failKey)) >= 5) return res.status(429).json({ error: 'Çok fazla deneme. 15 dakika bekle.' });
    const okUser = same(user, ADMIN_USER), okPass = same(pass, ADMIN_PASS);
    if (!okUser || !okPass) {
      await db('INCR', failKey);
      await db('EXPIRE', failKey, 900);
      return res.status(401).json({ error: 'Kullanıcı adı veya şifre yanlış.' });
    }
    await db('DEL', failKey);

    const site = await load();
    if (action === 'settings') {
      site.title = String(data.title || site.title).slice(0, 60);
      site.text = String(data.text || '').slice(0, 200);
      if (/^#[0-9a-f]{6}$/i.test(data.color)) site.color = data.color;
    } else if (action === 'save') {
      const old = site.games.find(g => g.id === data.id);
      const name = String(data.name || '').trim().slice(0, 60);
      if (!name || !/^https?:\/\//i.test(data.url)) return res.status(400).json({ error: 'Oyun adı ve https:// ile başlayan link gerekli.' });
      if (!old && !data.image) return res.status(400).json({ error: 'Oyun fotoğrafı seç.' });
      const game = old || { id: crypto.randomUUID() };
      Object.assign(game, { name, url: data.url });
      if (data.image) {
        await db('SET', 'img:' + game.id, data.image);
        game.v = Date.now();
      }
      if (!old) site.games.unshift(game);
    } else if (action === 'delete') {
      site.games = site.games.filter(g => g.id !== data.id);
      await db('DEL', 'img:' + data.id);
    } else if (action !== 'login') {
      return res.status(400).json({ error: 'Bilinmeyen işlem.' });
    }
    if (action !== 'login') await db('SET', 'site', JSON.stringify(site));
    res.json(site);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Sunucu hatası.' });
  }
};
