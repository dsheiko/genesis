/**
 * Web Worker entry: the simulation runs here, the page only draws views.
 * Messages in:  { type: "init", settings } | { type: "run", n } | { type: "view", index } | { type: "branch", index }
 * Messages out: { type: "ready" | "done" | "view", ...result } | { type: "progress", done, n } | { type: "error", message }
 */
import { SimHost } from "./host.js";

const host = new SimHost();

self.onmessage = ( e ) => {
  const msg = e.data;
  try {
    if ( msg.type === "init" ) {
      self.postMessage( { type: "ready", ...host.init( msg.settings ) } );
    } else if ( msg.type === "run" ) {
      const t0 = performance.now();
      const res = host.run( msg.n, ( done, n ) => self.postMessage( { type: "progress", done, n } ) );
      self.postMessage( { type: "done", ms: performance.now() - t0, ...res } );
    } else if ( msg.type === "view" ) {
      self.postMessage( { type: "view", ...host.viewAt( msg.index ) } );
    } else if ( msg.type === "branch" ) {
      self.postMessage( { type: "ready", ...host.branch( msg.index ) } );
    }
  } catch ( err ) {
    self.postMessage( { type: "error", message: err.message, stack: err.stack } );
  }
};
