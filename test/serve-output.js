// Tiny static server to preview generated permit packs (dev only).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'output');
http.createServer((req, res) => {
  const files = fs.readdirSync(dir).filter((f) => /\.(html|svg)$/.test(f));
  const name = decodeURIComponent((req.url || '/').slice(1));
  if (!name) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(files.map((f) => `<p><a href="/${encodeURIComponent(f)}">${f}</a></p>`).join(''));
  }
  if (!files.includes(name)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': name.endsWith('.svg') ? 'image/svg+xml' : 'text/html; charset=utf-8' });
  res.end(fs.readFileSync(path.join(dir, name)));
}).listen(4810, '127.0.0.1');
