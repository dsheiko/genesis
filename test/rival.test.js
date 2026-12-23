import { test } from "node:test";
import assert from "node:assert/strict";
import { SimHost } from "../src/sim/host.js";
import { presetGenes, genomeFrom, lociObject, GENE_KEYS } from "../src/sim/genome.js";
import { PLANET_PRESETS, makePlanet, applyClimate } from "../src/sim/planet.js";
import { makeClimate, climateAt } from "../src/sim/climate.js";
import { rollOthers } from "../src/sim/species.js";
import {
  validateDesign, rivalMessages, planetSummary, othersSummary, designKey, memoryRecord, rememberGame, RIVAL_SCHEMA, MEMORY_LIMIT,
} from "../src/ai/rival.js";

const base = {
  seed: 9001,
  planet: PLANET_PRESETS[ "Earth-like" ],
  climate: { preset: "earth", tempo: 1 },
  founderLoci: lociObject( genomeFrom( presetGenes( "Generalist" ) ) ),
  diversity: 50,
  othersN: 4,
  othersSeed: 3,
  colonies: [ 500, 520, 700 ],
  experiment: "rival",
};

function design( over = {} ) {
  return { plan: "Fast runner for open grassland.", genes: presetGenes( "Runner" ), diversity: 60, colonies: 4, ...over };
}

function withRival() {
  const d = validateDesign( design() ).design;
  return { ...base, rival: d };
}

test( "a valid design passes and gets loci that sum to its genes", () => {
  const res = validateDesign( JSON.stringify( design() ) );
  assert.ok( res.ok, res.error );
  for ( const k of GENE_KEYS ) {
    assert.equal( res.design.loci[ k ].reduce( ( a, b ) => a + b, 0 ), res.design.genes[ k ] );
  }
  assert.equal( res.design.colonies, 4 );
} );

test( "invalid designs are refused with a reason the model can act on", () => {
  assert.match( validateDesign( "not json" ).error, /JSON/ );
  const missing = design();
  missing.genes = { ...missing.genes };
  delete missing.genes.lungs;
  assert.match( validateDesign( missing ).error, /lungs/ );
  assert.match( validateDesign( design( { genes: { ...presetGenes( "Runner" ), size: 140 } } ) ).error, /size/ );
  assert.match( validateDesign( design( { genes: { ...presetGenes( "Runner" ), size: 50.5 } } ) ).error, /size/ );
  assert.match( validateDesign( design( { colonies: 9 } ) ).error, /colonies/ );
  assert.match( validateDesign( design( { diversity: -1 } ) ).error, /diversity/ );
  const all = Object.fromEntries( GENE_KEYS.map( ( k ) => [ k, 100 ] ) );
  assert.match( validateDesign( design( { genes: all } ) ).error, /budget/ );
} );

test( "the prompt has the planet, the others and past games, never the player's genome", () => {
  const planet = makePlanet( { seed: base.seed, ...base.planet } );
  applyClimate( planet, climateAt( makeClimate( { seed: base.seed, preset: "earth", tempo: 1 } ), 0 ) );
  const others = othersSummary( rollOthers( planet, 4, 3 ) );
  const memory = Array.from( { length: MEMORY_LIMIT + 3 }, ( _, i ) => ( {
    id: String( i ), planet: `planet ${ i }`, genes: presetGenes( "Digger" ), diversity: 40, colonies: 3, gens: 300,
    extinctGen: i % 2 ? 120 : null, finalCause: "thirst", peak: 400, produced: 1, causes: [ { cause: "thirst", share: 0.4 } ], versus: "x",
  } ) );
  const [ system, user ] = rivalMessages( { planet: planetSummary( planet, base ), others, memory } );
  assert.equal( system.role, "system" );
  assert.match( user.content, /temperature 50/ );
  assert.match( user.content, /plant eater/ );
  assert.match( user.content, /died out at generation 120/ );
  // only the newest MEMORY_LIMIT games
  assert.match( user.content, new RegExp( `planet ${ MEMORY_LIMIT - 1 }\\b` ) );
  assert.doesNotMatch( user.content, new RegExp( `planet ${ MEMORY_LIMIT }\\b` ) );
  assert.doesNotMatch( system.content + user.content, /founderLoci|Generalist/ );
  assert.deepEqual( RIVAL_SCHEMA.required, [ "plan", "genes", "diversity", "colonies" ] );
} );

test( "the design key changes with the planet and the random species, not with the player's genome", () => {
  const k = designKey( base );
  assert.equal( designKey( { ...base, founderLoci: {}, colonies: [ 1 ] } ), k );
  assert.notEqual( designKey( { ...base, othersSeed: 4 } ), k );
  assert.notEqual( designKey( { ...base, planet: { ...base.planet, temp: 51 } } ), k );
} );

test( "the rival's founder is a species of its own, placed with its colony count", () => {
  const h = new SimHost();
  const { view } = h.init( withRival() );
  const rv = view.species[ 1 ];
  assert.equal( rv.isRival, true );
  assert.equal( rv.isPlayer, false );
  assert.equal( rv.root, 1 );
  assert.equal( rv.pop, 4 * 8 );
  assert.equal( view.species.filter( ( s ) => s.isRival ).length, 1 );
  assert.equal( view.lineage.pop, 3 * 8 );
  assert.equal( view.rival.pop, 32 );
} );

test( "a game with a stored rival replays the same and never needs the model", () => {
  const a = new SimHost();
  const b = new SimHost();
  a.init( withRival() );
  b.init( withRival() );
  const fa = a.run( 60 );
  const fb = b.run( 60 );
  assert.equal( JSON.stringify( fa.view.species.map( ( s ) => [ s.pop, s.genes ] ) ), JSON.stringify( fb.view.species.map( ( s ) => [ s.pop, s.genes ] ) ) );
} );

test( "the report keeps the rival apart from your lineage and the others", () => {
  const h = new SimHost();
  h.init( withRival() );
  const { report, view } = h.run( 120 );
  assert.ok( report.rival );
  assert.ok( report.others.every( ( o ) => !view.species[ o.id ].isRival ) );
  const rivalSpecies = view.species.filter( ( s ) => s.isRival );
  assert.equal( report.rival.popAfter, rivalSpecies.reduce( ( a, s ) => a + s.pop, 0 ) );
  // every species born from the rival stays in the rival's lineage
  for ( const s of rivalSpecies ) {
    assert.equal( s.root, 1 );
  }
  assert.ok( view.rival.causes.every( ( c ) => c.cause !== "old age" ) );
  assert.match( view.experiment.metric, /rival|you/ );
  if ( view.rival.pop > 0 ) {
    assert.notEqual( view.species[ 1 ].name, "Rival" );
  }
} );

test( "without a rival nothing changes in the report", () => {
  const h = new SimHost();
  h.init( { ...base, experiment: "none" } );
  const { report, view } = h.run( 20 );
  assert.equal( report.rival, null );
  assert.equal( view.rival, null );
} );

test( "each game is one memory record, newest first", () => {
  const settings = withRival();
  settings.rival.planet = "test planet";
  const h = new SimHost();
  h.init( settings );
  const { view } = h.run( 40 );
  const rec = memoryRecord( "g1", settings.rival, view );
  assert.equal( rec.gens, 40 );
  assert.equal( rec.planet, "test planet" );
  let mem = rememberGame( [], rec );
  mem = rememberGame( mem, { ...rec, id: "g2" } );
  mem = rememberGame( mem, { ...rec, gens: 80 } );
  assert.deepEqual( mem.map( ( m ) => m.id ), [ "g1", "g2" ] );
  assert.equal( mem[ 0 ].gens, 80 );
} );
