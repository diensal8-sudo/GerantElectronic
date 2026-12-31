import 'dotenv/config';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApiRequest } from './server/api.js';

const projectDirectory = path.dirname(fileURLToPath(import.meta.url));
const publicDirectory = path.resolve(projectDirectory, 'dist');
const port = Number(process.env.PORT || 3000);
const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp'
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    await handleApiRequest(req, res);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end();
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400);
    res.end('Percorso non valido');
    return;
  }

  const requestedPath = pathname === '/'
    ? path.join(publicDirectory, 'index.html')
    : path.resolve(publicDirectory, `.${pathname}`);
  if (!requestedPath.startsWith(`${publicDirectory}${path.sep}`) && requestedPath !== publicDirectory) {
    res.writeHead(404);
    res.end('Non trovato');
    return;
  }

  try {
    let filePath = requestedPath;
    let contents;
    try {
      contents = await readFile(filePath);
    } catch (error) {
      if (error.code !== 'ENOENT' || path.extname(filePath)) throw error;
      filePath = path.join(publicDirectory, 'index.html');
      contents = await readFile(filePath);
    }

    res.writeHead(200, {
      'Cache-Control': path.basename(filePath) === 'index.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
      'Content-Type': mimeTypes[path.extname(filePath)] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(req.method === 'HEAD' ? undefined : contents);
  } catch (error) {
    const notFound = error.code === 'ENOENT';
    res.writeHead(notFound ? 404 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(notFound ? 'Non trovato' : 'Errore del server');
    if (!notFound) console.error('Errore file statico:', error);
  }
});

server.listen(port, '0.0.0.0', () => {
  console.log(`Gerant Electronic è attivo sulla porta ${port}.`);
});
