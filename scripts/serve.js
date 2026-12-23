// Minimal static server for local development: `npm start`, then open http://localhost:8080.
// ES modules and Web Workers need http://, file:// won't load them. The game has no server
// side: any static host (GitHub Pages, nginx, `python3 -m http.server`) serves it the same way.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";

const ROOT = resolve( import.meta.dirname, ".." );
const PORT = Number( process.env.PORT ) || 8080;
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

createServer( async ( req, res ) => {
  const url = new URL( req.url, "http://localhost" );
  let path = decodeURIComponent( url.pathname );
  if ( path.endsWith( "/" ) ) {
    path += "index.html";
  }
  const file = normalize( join( ROOT, path ) );
  if ( !file.startsWith( ROOT ) ) {
    res.writeHead( 403 ).end();
    return;
  }
  try {
    const body = await readFile( file );
    res.writeHead( 200, { "Content-Type": TYPES[ extname( file ) ] || "application/octet-stream", "Cache-Control": "no-store" } );
    res.end( body );
  } catch {
    res.writeHead( 404 ).end( "Not found" );
  }
} ).listen( PORT, "127.0.0.1", () => {
  console.info( `Genesis on http://localhost:${ PORT }` );
} );
