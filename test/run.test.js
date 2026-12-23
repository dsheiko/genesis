import { test } from "node:test";
import assert from "node:assert/strict";
import { SimHost } from "../src/sim/host.js";
import { presetGenes, genomeFrom, lociObject } from "../src/sim/genome.js";
import { PLANET_PRESETS } from "../src/sim/planet.js";
import { CAUSES } from "../src/sim/ecology.js";

const settings = {
  seed: 9001,
  planet: PLANET_PRESETS[ "Earth-like" ],
  climate: { preset: "earth", tempo: 1 },
  founderLoci: lociObject( genomeFrom( presetGenes( "Generalist" ) ) ),
  diversity: 50,
  othersN: 4,
  othersSeed: 3,
  colonies: [ 500, 520, 700 ],
  experiment: "colonise",
};

function fingerprint( res ) {
  return JSON.stringify( res.view.species.map( ( s ) => [ s.name, s.pop, s.genes ] ) ) + res.view.gen;
}

test( "same seed, settings and run lengths give the same history", () => {
  const a = new SimHost();
  const b = new SimHost();
  a.init( settings );
  b.init( settings );
  a.run( 30 );
  b.run( 30 );
  assert.equal( fingerprint( a.run( 20 ) ), fingerprint( b.run( 20 ) ) );
} );

test( "branching from a snapshot replays the same future", () => {
  const h = new SimHost();
  h.init( settings );
  h.run( 20 );
  const first = fingerprint( h.run( 25 ) );
  h.branch( 1 );
  assert.equal( h.history.length, 2 );
  assert.equal( fingerprint( h.run( 25 ) ), first );
} );

test( "the report is built from logged data", () => {
  const h = new SimHost();
  h.init( settings );
  const { report, view } = h.run( 40 );
  assert.equal( report.from, 0 );
  assert.equal( report.to, 40 );
  assert.equal( view.gen, 40 );
  for ( const c of report.lineage.causes ) {
    assert.ok( CAUSES.includes( c.cause ), c.cause );
  }
  const total = report.lineage.causes.reduce( ( s, c ) => s + c.share, 0 );
  assert.ok( total === 0 || Math.abs( total - 1 ) < 1e-9 );
  // the founder is named after the first run, if it lives
  if ( view.lineage.pop > 0 ) {
    assert.notEqual( view.species[ 0 ].name, "Founder" );
  }
  assert.match( view.experiment.metric, /land|no life/ );
} );

test( "no organism settles on a tile it can't breathe on", async () => {
  const { createWorld, stepGeneration } = await import( "../src/sim/world.js" );
  const { canLiveOn } = await import( "../src/sim/ecology.js" );
  const st = createWorld( { ...settings, othersN: 10, othersSeed: 11 } );
  for ( let gen = 0; gen < 40; gen++ ) {
    stepGeneration( st, null );
    // newborns (age 1) may still be on a mutant's wrong tile; everyone older has passed a survival check there
    const wrong = st.orgs.filter( ( o ) => o.age > 1 && !canLiveOn( o.g, st.planet.tiles[ o.tile ] ) );
    assert.equal( wrong.length, 0, `gen ${ gen }: ${ wrong.length } misplaced` );
  }
} );
