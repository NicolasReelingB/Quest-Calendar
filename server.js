const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'party.json');
const PORT = Number(process.env.PORT || 3000);
const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8' };

fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE, JSON.stringify({ players: [], weeks: {} }, null, 2));

function readState() {
  try {
    const state = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (Array.isArray(state.players) && state.weeks && typeof state.weeks === 'object') return state;
  } catch (error) { console.error('Could not read planner data:', error.message); }
  return { players: [], weeks: {} };
}
function writeState(state) {
  const temp = `${DATA_FILE}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(state, null, 2));
  fs.renameSync(temp, DATA_FILE);
}
function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', 'Content-Length':Buffer.byteLength(body) });
  res.end(body);
}
function applyAction(state, action) {
  if (!action || typeof action.type !== 'string') throw new Error('Invalid action.');
  if (action.type === 'add-player') {
    const p = action.player;
    if (!p || typeof p.id !== 'string' || typeof p.name !== 'string' || !p.name.trim() || p.name.length > 24) throw new Error('Enter a valid player name.');
    if (state.players.some(x => x.name.toLowerCase() === p.name.trim().toLowerCase())) throw new Error('That player is already in the party.');
    state.players.push({ id:p.id, name:p.name.trim() });
  } else if (action.type === 'rename-player') {
    const player = state.players.find(p => p.id === action.playerId);
    const name = String(action.name || '').trim();
    if (!player || !name || name.length > 24) throw new Error('Enter a valid player name.');
    if (state.players.some(p => p.id !== player.id && p.name.toLowerCase() === name.toLowerCase())) throw new Error('That player is already in the party.');
    player.name = name;
  } else if (action.type === 'remove-player') {
    throw new Error('Adventurers cannot be deleted.');
  } else if (action.type === 'toggle-slot') {
    const weekKey = String(action.week || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekKey) || !state.players.some(p => p.id === action.playerId) || !/^[0-6]-(?:[8-9]|1[0-9]|2[0-3])$/.test(action.slot)) throw new Error('Invalid availability slot.');
    state.weeks[weekKey] ||= {};
    state.weeks[weekKey][action.playerId] ||= [];
    const slots = state.weeks[weekKey][action.playerId];
    const index = slots.indexOf(action.slot);
    if (index < 0) slots.push(action.slot); else slots.splice(index, 1);
  } else if (action.type === 'set-slots') {
    const weekKey = String(action.week || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekKey) || !state.players.some(p => p.id === action.playerId) || !Array.isArray(action.changes)) throw new Error('Invalid availability change.');
    for (const change of action.changes) {
      if (!change || !/^[0-6]-(?:[8-9]|1[0-9]|2[0-3])$/.test(change.slot) || typeof change.selected !== 'boolean') throw new Error('Invalid availability slot.');
    }
    state.weeks[weekKey] ||= {};
    state.weeks[weekKey][action.playerId] ||= [];
    const slots = state.weeks[weekKey][action.playerId];
    for (const { slot, selected } of action.changes) {
      const index = slots.indexOf(slot);
      if (selected && index < 0) slots.push(slot);
      if (!selected && index >= 0) slots.splice(index, 1);
    }
  } else if (action.type === 'clear-player-week') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(action.week || '')) || !state.players.some(p => p.id === action.playerId)) throw new Error('Invalid player or week.');
    state.weeks[action.week] ||= {};
    state.weeks[action.week][action.playerId] = [];
  } else throw new Error('Unknown action.');
}
function serveFile(req, res) {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const requested = pathname === '/' ? 'index.html' : pathname.slice(1);
  const file = path.resolve(ROOT, requested);
  if (!file.startsWith(`${ROOT}${path.sep}`) || file === DATA_FILE || requested.includes('..')) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (error, content) => {
    if (error) { res.writeHead(error.code === 'ENOENT' ? 404 : 500); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type':MIME[path.extname(file)] || 'application/octet-stream', 'X-Content-Type-Options':'nosniff' });
    res.end(content);
  });
}
const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/api/state') return sendJson(res, 200, readState());
  if (req.method === 'POST' && req.url === '/api/action') {
    let body = '';
    req.on('data', chunk => { body += chunk; if (body.length > 16_384) req.destroy(); });
    req.on('end', () => {
      try { const state = readState(); applyAction(state, JSON.parse(body)); writeState(state); sendJson(res, 200, state); }
      catch (error) { sendJson(res, 400, { error:error.message }); }
    });
    return;
  }
  if (req.method === 'GET') return serveFile(req, res);
  res.writeHead(405); res.end('Method not allowed');
});
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Quest Calendar is running at http://localhost:${PORT}`);
  console.log('For other devices on your home network, use this computer’s local IP address with the same port.');
  console.log(`Shared schedule file: ${DATA_FILE}`);
});
