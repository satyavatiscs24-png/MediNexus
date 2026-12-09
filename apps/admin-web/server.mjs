import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

function parseDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const out = {};
  for (const raw of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const idx = line.indexOf('=');
    const k = line.slice(0, idx).trim();
    let v = line.slice(idx + 1).trim();
    if (v.length >= 2 && v[0] === v[v.length - 1] && (v[0] === '"' || v[0] === "'")) {
      v = v.slice(1, -1);
    }
    out[k] = v;
  }
  return out;
}

const adminEnv = parseDotEnv(path.join(__dirname, '.env'));
// Fallback strictly to public Supabase project URL/anon key from driver-mobile/.env if admin-web/.env is not yet created.
const driverPublicEnv = parseDotEnv(path.join(repoRoot, 'apps', 'driver-mobile', '.env'));

const runtimeConfig = {
  supabaseUrl: (process.env.ADMIN_SUPABASE_URL || adminEnv.ADMIN_SUPABASE_URL || driverPublicEnv.EXPO_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, ''),
  supabaseAnonKey: (process.env.ADMIN_SUPABASE_ANON_KEY || adminEnv.ADMIN_SUPABASE_ANON_KEY || driverPublicEnv.EXPO_PUBLIC_SUPABASE_ANON_KEY || '').trim(),
  apiUrl: (process.env.ADMIN_API_URL || adminEnv.ADMIN_API_URL || 'http://127.0.0.1:8000').trim().replace(/\/+$/, ''),
};

const port = Number(process.env.ADMIN_PORT || adminEnv.ADMIN_PORT || 8083);

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

const server = http.createServer((req, res) => {
  const reqPath = (req.url || '/').split('?')[0];

  if (reqPath === '/config.json') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(runtimeConfig));
    return;
  }

  const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const fullPath = path.resolve(__dirname, rel);
  if (!fullPath.startsWith(__dirname) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const ext = path.extname(fullPath);
  res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(fullPath).pipe(res);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`LifeSaver Admin Control running on http://127.0.0.1:${port}`);
  console.log(`FastAPI endpoint: ${runtimeConfig.apiUrl}`);
  console.log(`Supabase Auth: ${runtimeConfig.supabaseUrl || '(enter in UI or set apps/admin-web/.env)'}`);
});
