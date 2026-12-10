// THE DS PRODUCTIONS - Dev Studio Server
// One file. No npm packages needed. Run: node server.js
// Settings (environment variables):
//   PORT       - server port (Render sets this automatically)
//   STUDIO_PIN - your secret studio PIN (change it! default 1234)
//   DATA_DIR   - folder for albums + photos (point this at a
//                persistent disk on paid hosting, e.g. /data)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const STUDIO_PIN = process.env.STUDIO_PIN || '1234';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

let db = { albums: [], portfolio: [] };
try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch (e) {}
function save() { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }
function uid() { return crypto.randomBytes(8).toString('hex'); }
function albumCode() {
  return 'DS-' + crypto.randomBytes(3).toString('hex').toUpperCase();
}
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 60 * 1024 * 1024) { reject(new Error('Too large')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString() || '{}')); }
      catch (e) { resolve({}); }
    });
    req.on('error', reject);
  });
}
function isStudio(req) { return req.headers['x-studio-pin'] === STUDIO_PIN; }
function savePhoto(dataUrl) {
  const m = /^data:image\/(png|jpe?g|webp);base64,(.+)$/.exec(dataUrl || '');
  if (!m) return null;
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const name = uid() + '.' + ext;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), Buffer.from(m[2], 'base64'));
  return name;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  try {
    if (p === '/' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(PAGE);
    }
    if (p === '/health') return sendJson(res, 200, { ok: true });
    if (p.startsWith('/files/')) {
      const name = path.basename(p);
      const file = path.join(UPLOAD_DIR, name);
      if (!fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
      const ext = path.extname(name).slice(1).toLowerCase();
      const type = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400' });
      return fs.createReadStream(file).pipe(res);
    }
    if (p === '/api/portfolio' && req.method === 'GET') {
      return sendJson(res, 200, { portfolio: db.portfolio });
    }
    if (p.startsWith('/api/album/') && req.method === 'GET') {
      const code = decodeURIComponent(p.slice(11)).trim().toUpperCase();
      const album = db.albums.find((a) => a.code === code);
      if (!album) return sendJson(res, 404, { error: 'Album not found. Please check the code.' });
      if (!album.open) return sendJson(res, 403, { error: 'This album is currently closed by the studio.' });
      return sendJson(res, 200, { album: {
        client: album.client, event: album.event,
        download: album.download, photos: album.photos } });
    }
    if (p === '/api/studio/login' && req.method === 'POST') {
      const body = await readBody(req);
      if (body.pin !== STUDIO_PIN) return sendJson(res, 401, { error: 'Wrong PIN' });
      return sendJson(res, 200, { ok: true });
    }
    if (p.startsWith('/api/studio/')) {
      if (!isStudio(req)) return sendJson(res, 401, { error: 'Studio PIN required' });
      if (p === '/api/studio/albums' && req.method === 'GET') {
        return sendJson(res, 200, { albums: db.albums });
      }
      if (p === '/api/studio/albums' && req.method === 'POST') {
        const b = await readBody(req);
        if (!b.client) return sendJson(res, 400, { error: 'Client name is required' });
        const album = { id: uid(), code: albumCode(), client: b.client,
          event: b.event || 'Wedding', phone: b.phone || '',
          open: true, download: false, photos: [], created: Date.now() };
        db.albums.unshift(album); save();
        return sendJson(res, 200, { album });
      }
      const photoMatch = /^\/api\/studio\/albums\/([^/]+)\/photos$/.exec(p);
      if (photoMatch && req.method === 'POST') {
        const album = db.albums.find((a) => a.id === photoMatch[1]);
        if (!album) return sendJson(res, 404, { error: 'Album not found' });
        const b = await readBody(req);
        const name = savePhoto(b.dataUrl);
        if (!name) return sendJson(res, 400, { error: 'Only JPG, PNG or WebP photos' });
        album.photos.push(name); save();
        return sendJson(res, 200, { album });
      }
      const toggleMatch = /^\/api\/studio\/albums\/([^/]+)\/toggle$/.exec(p);
      if (toggleMatch && req.method === 'POST') {
        const album = db.albums.find((a) => a.id === toggleMatch[1]);
        if (!album) return sendJson(res, 404, { error: 'Album not found' });
        const b = await readBody(req);
        if (b.field === 'open' || b.field === 'download') album[b.field] = !album[b.field];
        save();
        return sendJson(res, 200, { album });
      }
      if (p === '/api/studio/portfolio' && req.method === 'POST') {
        const b = await readBody(req);
        const name = savePhoto(b.dataUrl);
        if (!name) return sendJson(res, 400, { error: 'Only JPG, PNG or WebP photos' });
        db.portfolio.unshift({ id: uid(), category: b.category || 'Wedding', photo: name });
        save();
        return sendJson(res, 200, { portfolio: db.portfolio });
      }
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  } catch (e) {
    sendJson(res, 500, { error: String(e.message || e) });
  }
});
server.listen(PORT, () => console.log('Dev Studio server running on port ' + PORT));

const PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>THE DS PRODUCTIONS</title>
<style>
*{box-sizing:border-box}body{margin:0;font-family:Georgia,serif;background:#0d0d0f;color:#f4efe6}
.wrap{max-width:880px;margin:0 auto;padding:24px 18px 90px}
h1{letter-spacing:.18em;font-size:26px;margin:8px 0 2px;text-align:center}
.sub{text-align:center;color:#c9a86a;letter-spacing:.3em;font-size:11px;text-transform:uppercase}
.card{background:#17171b;border:1px solid #2b2b31;border-radius:16px;padding:20px;margin:18px 0}
input,select{width:100%;padding:13px;margin:6px 0;border-radius:10px;border:1px solid #3a3a42;background:#0d0d0f;color:#fff;font-size:16px}
button{background:#c9a86a;color:#111;border:0;padding:13px 20px;border-radius:10px;font-weight:bold;cursor:pointer;width:100%;font-size:15px}
button.ghost{background:transparent;color:#c9a86a;border:1px solid #c9a86a;width:auto;padding:8px 14px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.ph{position:relative}.ph img{width:100%;height:180px;object-fit:cover;border-radius:10px;display:block}
.wm{position:absolute;right:8px;bottom:8px;font-size:10px;letter-spacing:.15em;color:rgba(255,255,255,.75);text-shadow:0 1px 4px #000}
.dl{display:block;text-align:center;margin-top:6px;color:#c9a86a;font-size:13px}
.msg{color:#e8b4b4;min-height:20px}.ok{color:#b7e3b7}
#studioBtn{position:fixed;right:14px;bottom:14px;width:auto;background:#222;color:#c9a86a;border:1px solid #c9a86a}
.hidden{display:none}.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.album{border-top:1px solid #2b2b31;padding:12px 0}code{color:#c9a86a;font-size:17px}
#splash{position:fixed;inset:0;background:#000;z-index:9;display:flex;flex-direction:column;align-items:center;justify-content:center;animation:splashOut .6s ease 2.7s forwards}
.cam{width:150px;height:100px;border:3px solid #f4efe6;border-radius:14px;position:relative;animation:camIn .5s ease}
.cam:before{content:"";position:absolute;top:-16px;left:18px;width:44px;height:14px;border:3px solid #f4efe6;border-bottom:0;border-radius:8px 8px 0 0}
.lens{width:52px;height:52px;border:3px solid #c9a86a;border-radius:50%;margin:20px auto}
.shutter{position:absolute;top:-24px;right:16px;width:20px;height:8px;background:#c9a86a;border-radius:3px;animation:press .3s ease .8s}
.flash{position:absolute;inset:-40px;background:#fff;opacity:0;animation:flash .35s ease 1.1s}
.bigS{font-size:90px;line-height:1;opacity:0;animation:showS .5s ease 1.6s forwards}
.lock{letter-spacing:.35em;opacity:0;animation:showS .5s ease 2s forwards;text-align:center}
@keyframes press{50%{transform:translateY(4px)}}
@keyframes flash{30%{opacity:.95}}
@keyframes showS{to{opacity:1}}
@keyframes camIn{from{transform:scale(.8);opacity:0}}
@keyframes splashOut{to{opacity:0;visibility:hidden}}
</style></head><body>
<div id="splash"><div class="cam"><div class="shutter"></div><div class="lens"></div><div class="flash"></div></div>
<div class="bigS">S</div><div class="lock">THE DS PRODUCTIONS<br><span style="color:#c9a86a;font-size:11px">PHOTOGRAPHY STUDIO</span></div></div>
<div class="wrap">
<h1>THE DS PRODUCTIONS</h1><div class="sub">Photography Studio</div>
<div class="card"><h2>Client Gallery</h2>
<p>Enter the album code shared by the studio to view your photographs.</p>
<input id="code" placeholder="Album code, e.g. DS-XXXXXX" style="text-transform:uppercase">
<button onclick="openAlbum()">Open My Album</button><p class="msg" id="msg"></p>
<div id="albumView"></div></div>
<div class="card"><h2>Portfolio</h2><div class="grid" id="portfolio"></div></div>
<div class="card"><h2>Customer Care</h2>
<p>Phone: 7987306713 &nbsp;|&nbsp; 9243265197<br>Email: sonishyam287@gmail.com</p></div>
<div class="card hidden" id="studioPanel"><h2>Studio</h2>
<div id="loginBox"><input id="pin" type="password" inputmode="numeric" placeholder="Studio PIN">
<button onclick="studioLogin()">Sign In</button></div>
<div id="studioBox" class="hidden">
<h3>Create Album</h3>
<input id="client" placeholder="Client name">
<select id="event"><option>Wedding</option><option>Haldi</option><option>Mehndi</option><option>Baraat</option><option>Pre-Wedding</option><option>Other</option></select>
<input id="phone" placeholder="Client phone (optional)">
<button onclick="createAlbum()">Create Album</button>
<h3>Albums</h3><div id="albums"></div>
<h3>Add Portfolio Photo</h3>
<select id="pfCat"><option>Wedding</option><option>Haldi</option><option>Mehndi</option><option>Baraat</option><option>Pre-Wedding</option></select>
<input type="file" id="pfFile" accept="image/*">
<button onclick="addPortfolio()">Add to Portfolio</button>
<p class="msg" id="smsg"></p></div></div>
</div>
<button id="studioBtn" onclick="document.getElementById('studioPanel').classList.toggle('hidden');window.scrollTo(0,document.body.scrollHeight)">Studio</button>
<script>
var PIN = sessionStorage.getItem('dsPin') || '';
function esc(s){return String(s||'').replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function api(path, opts){
  opts = opts || {}; opts.headers = opts.headers || {};
  opts.headers['Content-Type'] = 'application/json';
  if (PIN) opts.headers['x-studio-pin'] = PIN;
  return fetch(path, opts).then(function(r){
    return r.json().then(function(j){ if(!r.ok) throw new Error(j.error||'Error'); return j; });
  });
}
function openAlbum(){
  var code = document.getElementById('code').value.trim().toUpperCase();
  var msg = document.getElementById('msg'); msg.textContent = '';
  api('/api/album/' + encodeURIComponent(code)).then(function(j){
    var a = j.album, html = '<h3>' + esc(a.client) + ' - ' + esc(a.event) + '</h3><div class="grid">';
    a.photos.forEach(function(ph){
      html += '<div class="ph"><img src="/files/' + ph + '">';
      if (a.download) html += '<a class="dl" href="/files/' + ph + '" download>Download original</a>';
      else html += '<span class="wm">THE DS PRODUCTIONS</span>';
      html += '</div>';
    });
    html += '</div>';
    if (!a.photos.length) html += '<p>Photos will appear here soon.</p>';
    if (!a.download) html += '<p>Downloads are locked. The studio will enable original downloads after confirmation.</p>';
    document.getElementById('albumView').innerHTML = html;
  }).catch(function(e){ msg.textContent = e.message; });
}
function loadPortfolio(){
  api('/api/portfolio').then(function(j){
    document.getElementById('portfolio').innerHTML = j.portfolio.map(function(x){
      return '<div class="ph"><img src="/files/' + x.photo + '"><span class="wm">' + esc(x.category) + '</span></div>';
    }).join('') || '<p>Portfolio photographs will appear here.</p>';
  }).catch(function(){});
}
function studioLogin(){
  PIN = document.getElementById('pin').value;
  api('/api/studio/login', {method:'POST', body: JSON.stringify({pin: PIN})}).then(function(){
    sessionStorage.setItem('dsPin', PIN);
    document.getElementById('loginBox').classList.add('hidden');
    document.getElementById('studioBox').classList.remove('hidden');
    loadAlbums();
  }).catch(function(e){ document.getElementById('smsg').textContent = e.message; });
}
function createAlbum(){
  api('/api/studio/albums', {method:'POST', body: JSON.stringify({
    client: document.getElementById('client').value,
    event: document.getElementById('event').value,
    phone: document.getElementById('phone').value
  })}).then(function(){ loadAlbums(); })
  .catch(function(e){ document.getElementById('smsg').textContent = e.message; });
}
function loadAlbums(){
  api('/api/studio/albums').then(function(j){
    document.getElementById('albums').innerHTML = j.albums.map(function(a){
      var link = location.origin + '/?code=' + a.code;
      return '<div class="album"><b>' + esc(a.client) + '</b> - ' + esc(a.event) +
        '<br>Code: <code>' + a.code + '</code> | Photos: ' + a.photos.length +
        '<br><span style="word-break:break-all">' + link + '</span>' +
        '<div class="row" style="margin-top:8px">' +
        '<button class="ghost" onclick="copyText(\'' + link + '\')">Copy customer link</button>' +
        '<button class="ghost" onclick="toggleAlbum(\'' + a.id + '\',\'open\')">' + (a.open ? 'Close album' : 'Open album') + '</button>' +
        '<button class="ghost" onclick="toggleAlbum(\'' + a.id + '\',\'download\')">' + (a.download ? 'Lock downloads' : 'Allow downloads') + '</button></div>' +
        '<input type="file" multiple accept="image/*" onchange="uploadPhotos(\'' + a.id + '\', this)"></div>';
    }).join('') || '<p>No albums yet.</p>';
  }).catch(function(e){ document.getElementById('smsg').textContent = e.message; });
}
function copyText(t){ if (navigator.clipboard) navigator.clipboard.writeText(t); }
function toggleAlbum(id, field){
  api('/api/studio/albums/' + id + '/toggle', {method:'POST', body: JSON.stringify({field: field})})
    .then(loadAlbums);
}
function readFile(file){
  return new Promise(function(resolve){
    var r = new FileReader();
    r.onload = function(){ resolve(r.result); };
    r.readAsDataURL(file);
  });
}
function uploadPhotos(id, input){
  var files = Array.prototype.slice.call(input.files);
  var chain = Promise.resolve();
  files.forEach(function(f){
    chain = chain.then(function(){ return readFile(f); }).then(function(dataUrl){
      return api('/api/studio/albums/' + id + '/photos',
        {method:'POST', body: JSON.stringify({dataUrl: dataUrl})});
    });
  });
  chain.then(loadAlbums).catch(function(e){
    document.getElementById('smsg').textContent = e.message;
  });
}
function addPortfolio(){
  var f = document.getElementById('pfFile').files[0];
  if (!f) return;
  readFile(f).then(function(dataUrl){
    return api('/api/studio/portfolio', {method:'POST', body: JSON.stringify({
      category: document.getElementById('pfCat').value, dataUrl: dataUrl })});
  }).then(loadPortfolio).catch(function(e){
    document.getElementById('smsg').textContent = e.message;
  });
}
loadPortfolio();
var q = new URLSearchParams(location.search).get('code');
if (q) { document.getElementById('code').value = q; openAlbum(); }
</script></body></html>`;
