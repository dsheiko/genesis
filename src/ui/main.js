/**
 * Entry point: the start screen sets up a world, the run screen plays it.
 */
import { $ } from "./dom.js";
import { initStart, showStart } from "./start.js";
import { initRun, startRun } from "./run.js";

function show( id ) {
  $( "#startScreen" ).hidden = id !== "start";
  $( "#runScreen" ).hidden = id !== "run";
}

async function play( settings ) {
  show( "run" );
  await startRun( settings );
}

initStart( play );
initRun( {
  toSetup( opts ) {
    show( "start" );
    showStart( opts );
  },
  restart( settings ) {
    play( settings );
  },
} );
show( "start" );
