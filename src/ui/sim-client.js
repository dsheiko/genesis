/**
 * Talks to the simulation in its Web Worker. One request at a time; each call
 * returns a promise for the worker's answer. Progress during a run goes to onProgress.
 */
export class SimClient {
  constructor() {
    this.worker = new Worker( new URL( "../sim/worker.js", import.meta.url ), { type: "module" } );
    this.pending = null;
    this.onProgress = null;
    this.worker.onmessage = ( e ) => {
      const msg = e.data;
      if ( msg.type === "progress" ) {
        if ( this.onProgress ) {
          this.onProgress( msg.done, msg.n );
        }
        return;
      }
      const p = this.pending;
      this.pending = null;
      if ( !p ) {
        return;
      }
      if ( msg.type === "error" ) {
        console.error( msg.stack || msg.message );
        p.reject( new Error( msg.message ) );
      } else {
        p.resolve( msg );
      }
    };
    this.worker.onerror = ( e ) => {
      console.error( e.message );
      if ( this.pending ) {
        this.pending.reject( new Error( e.message ) );
        this.pending = null;
      }
    };
  }

  request( msg ) {
    if ( this.pending ) {
      return Promise.reject( new Error( "The simulation is busy" ) );
    }
    return new Promise( ( resolve, reject ) => {
      this.pending = { resolve, reject };
      this.worker.postMessage( msg );
    } );
  }

  init( settings ) {
    return this.request( { type: "init", settings } );
  }

  run( n ) {
    return this.request( { type: "run", n } );
  }

  view( index ) {
    return this.request( { type: "view", index } );
  }

  branch( index ) {
    return this.request( { type: "branch", index } );
  }

  terminate() {
    this.worker.terminate();
  }
}
