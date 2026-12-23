import { test } from "node:test";
import assert from "node:assert/strict";
import { Rng } from "../src/sim/rng.js";
import {
  GENE_COUNT, GENOME_LENGTH, GI, genomeFrom, express, geneObject, presetGenes, recombine, mutate,
  macroMutate, MACRO_MIN, MACRO_MAX, geneArray,
  codon, CODON_STEP, lociObject, splitLoci, diversify, upkeep, describe,
} from "../src/sim/genome.js";
import { makePlanet, applyClimate, NEIGHBOURS, TILE_COUNT, hexDistance, PLANET_PRESETS } from "../src/sim/planet.js";
import { makeClimate, climateStep, climateAt, icePhase, describePhase } from "../src/sim/climate.js";

test( "rng is deterministic and restorable", () => {
  const a = new Rng( 42 );
  const b = new Rng( 42 );
  const seqA = Array.from( { length: 5 }, () => a.next() );
  assert.deepEqual( seqA, Array.from( { length: 5 }, () => b.next() ) );
  const s = a.state;
  const x = a.next();
  a.state = s;
  assert.equal( a.next(), x );
} );

test( "splitLoci sums to the gene value and stays in range", () => {
  for ( const v of [ 0, 1, 37, 50, 99, 100 ] ) {
    const l = splitLoci( v, "coat" );
    assert.equal( l.reduce( ( p, q ) => p + q, 0 ), v );
    assert.ok( l.every( ( x ) => x >= 0 && x <= 25 ) );
  }
} );

test( "genome round-trips through genes", () => {
  const g = presetGenes( "Runner" );
  const genome = genomeFrom( g );
  assert.equal( genome.length, GENOME_LENGTH );
  assert.deepEqual( geneObject( express( genome ) ), g );
} );

test( "recombination takes whole chromosomes from the parents", () => {
  const a = genomeFrom( presetGenes( "Runner" ) );
  const b = genomeFrom( presetGenes( "Swimmer" ) );
  const rng = new Rng( 7 );
  for ( let n = 0; n < 50; n++ ) {
    const c = recombine( a, b, rng, 0 );
    // without crossover, each chromosome is all-a or all-b: check chromosome I (genes 0..1)
    const sizeFromA = c.slice( 0, 4 ).every( ( v, i ) => v === a[ i ] );
    const limbsFromA = c.slice( 4, 8 ).every( ( v, i ) => v === a[ 4 + i ] );
    const sizeFromB = c.slice( 0, 4 ).every( ( v, i ) => v === b[ i ] );
    const limbsFromB = c.slice( 4, 8 ).every( ( v, i ) => v === b[ 4 + i ] );
    assert.ok( ( sizeFromA && limbsFromA ) || ( sizeFromB && limbsFromB ) );
  }
} );

test( "mutation changes about the expected number of loci", () => {
  const rng = new Rng( 3 );
  let total = 0;
  for ( let n = 0; n < 2000; n++ ) {
    total += mutate( genomeFrom( presetGenes( "Generalist" ) ), 1, rng );
  }
  const mean = total / 2000;
  assert.ok( mean > 0.6 && mean < 1.2, `mean ${ mean }` );
} );

test( "a macro-mutation moves one gene by 15 to 35 points", () => {
  const rng = new Rng( 5 );
  const base = express( genomeFrom( presetGenes( "Generalist" ) ) );
  for ( let n = 0; n < 500; n++ ) {
    const g = genomeFrom( presetGenes( "Generalist" ) );
    macroMutate( g, rng );
    const after = express( g );
    const moved = [ ...after ].map( ( v, i ) => v - base[ i ] ).filter( ( d ) => d !== 0 );
    assert.equal( moved.length, 1 );
    const d = Math.abs( moved[ 0 ] );
    // a gene near 0 or 100 can't move the full step
    const gi = [ ...after ].findIndex( ( v, i ) => v !== base[ i ] );
    const room = moved[ 0 ] > 0 ? 100 - base[ gi ] : base[ gi ];
    assert.ok( d <= MACRO_MAX && d >= Math.min( MACRO_MIN, room ), `moved ${ d }` );
  }
} );

test( "macro-mutations are rare: about 1 birth in 300 at radiation 30", () => {
  const rng = new Rng( 9 );
  const base = express( genomeFrom( presetGenes( "Generalist" ) ) );
  let big = 0;
  for ( let n = 0; n < 30000; n++ ) {
    const g = genomeFrom( presetGenes( "Generalist" ) );
    mutate( g, 0.8, rng );
    const after = express( g );
    if ( after.some( ( v, i ) => Math.abs( v - base[ i ] ) >= MACRO_MIN ) ) {
      big++;
    }
  }
  assert.ok( big > 60 && big < 150, `${ big } of 30000` );
} );

test( "codons follow the gene value in steps", () => {
  assert.equal( codon( [ 1, 2, 3, 4 ] ), codon( [ 1, 2, 3, 4 ] ) );
  // a point or two of drift inside one step keeps the codon
  assert.equal( codon( [ 10, 10, 10, 10 ] ), codon( [ 11, 10, 10, 10 ] ) );
  assert.equal( codon( [ 10, 10, 10, 10 ] ), codon( [ 4, 16, 10, 10 ] ) );
  // every step of one gene has its own codon, and genes spell the same step differently
  for ( let gi = 0; gi < GENE_COUNT; gi++ ) {
    const seen = new Set();
    for ( let v = 0; v <= 100; v += CODON_STEP ) {
      seen.add( codon( [ v, 0, 0, 0 ], gi ) );
    }
    assert.equal( seen.size, Math.floor( 100 / CODON_STEP ) + 1 );
  }
  assert.notEqual( codon( [ 10, 10, 10, 10 ], 0 ), codon( [ 10, 10, 10, 10 ], 1 ) );
  const genome = genomeFrom( presetGenes( "Digger" ) );
  const loci = lociObject( genome );
  assert.equal( Object.keys( loci ).length, GENE_COUNT );
} );

test( "diversity 0 gives clones", () => {
  const g = genomeFrom( presetGenes( "Generalist" ) );
  assert.deepEqual( diversify( g, 0, new Rng( 1 ) ), g );
  const d = diversify( g, 100, new Rng( 1 ) );
  assert.ok( d.some( ( v, i ) => Math.abs( v - g[ i ] ) <= 4 ) );
  assert.ok( d.every( ( v, i ) => Math.abs( v - g[ i ] ) <= 4 ) );
} );

test( "upkeep and phenotype words", () => {
  const g = presetGenes( "Generalist" );
  assert.ok( upkeep( g ) > 30 && upkeep( g ) < 70 );
  assert.match( describe( presetGenes( "Small hunter" ) ), /meat eater/ );
  assert.equal( GI.brood, 14 );
} );

test( "planet has land and water, neighbours are symmetric", () => {
  const p = makePlanet( { seed: 48213, ...PLANET_PRESETS[ "Earth-like" ] } );
  assert.equal( p.tiles.length, TILE_COUNT );
  const land = p.tiles.filter( ( t ) => !t.water ).length;
  assert.ok( land > 200 && land < TILE_COUNT - 200, `land ${ land }` );
  for ( let i = 0; i < TILE_COUNT; i++ ) {
    for ( const j of NEIGHBOURS[ i ] ) {
      assert.ok( NEIGHBOURS[ j ].includes( i ) );
      assert.equal( hexDistance( i, j ), 1 );
    }
  }
} );

test( "planet is deterministic by seed", () => {
  const a = makePlanet( { seed: 5, ...PLANET_PRESETS[ "Earth-like" ] } );
  const b = makePlanet( { seed: 5, ...PLANET_PRESETS[ "Earth-like" ] } );
  assert.deepEqual( a.tiles.map( ( t ) => t.biome ), b.tiles.map( ( t ) => t.biome ) );
} );

test( "ice age lowers the sea and cools the planet", () => {
  const p = makePlanet( { seed: 9, ...PLANET_PRESETS[ "Earth-like" ] } );
  const cl = makeClimate( { seed: 9, preset: "calm", tempo: 1 } );
  const warmGen = 1000 - cl.iceOffset;
  const coldGen = warmGen + 890;
  assert.ok( icePhase( cl, coldGen ).ice > icePhase( cl, warmGen ).ice );
  applyClimate( p, climateAt( cl, warmGen ) );
  const landWarm = p.tiles.filter( ( t ) => !t.water ).length;
  const tempWarm = p.tiles.reduce( ( s, t ) => s + t.temp, 0 );
  applyClimate( p, climateAt( cl, coldGen ) );
  assert.ok( p.tiles.filter( ( t ) => !t.water ).length > landWarm );
  assert.ok( p.tiles.reduce( ( s, t ) => s + t.temp, 0 ) < tempWarm );
  assert.match( describePhase( cl, warmGen + 100 ).short, /cooling/ );
} );

test( "random events happen at about the scheduled rate", () => {
  const cl = makeClimate( { seed: 2, preset: "earth", tempo: 1 } );
  let volcanic = 0;
  let shifts = 0;
  for ( let g = 0; g < 6000; g++ ) {
    for ( const e of climateStep( cl, g ) ) {
      if ( e.type === "volcanic" ) {
        volcanic++;
      } else {
        shifts++;
      }
    }
  }
  assert.ok( volcanic > 60 && volcanic < 150, `volcanic ${ volcanic }` );
  assert.ok( shifts > 20 && shifts < 65, `shifts ${ shifts }` );
  const calm = makeClimate( { seed: 2, preset: "calm", tempo: 1 } );
  for ( let g = 0; g < 1000; g++ ) {
    assert.equal( climateStep( calm, g ).length, 0 );
  }
} );

test( "fish stay in water, land animals stay on land, divers use both", async () => {
  const { breathing, canLiveOn, habitatRisks } = await import( "../src/sim/ecology.js" );
  const genes = ( o ) => express( genomeFrom( Object.assign( presetGenes( "Generalist" ), o ) ) );
  const fish = genes( { swim: 85, lungs: 20 } );
  const whale = genes( { swim: 88, lungs: 80 } );
  const deer = genes( { swim: 20, lungs: 70 } );
  assert.equal( breathing( fish ), "gills" );
  assert.equal( breathing( whale ), "diver" );
  assert.equal( breathing( deer ), "air" );
  const sea = { water: true, biome: "ocean", depth: 0.2, temp: 0.5, season: 0, moist: 1, alt: 0 };
  const shallows = { ...sea, biome: "shallows", depth: 0.02 };
  const ice = { ...sea, biome: "seaIce" };
  const land = { water: false, biome: "grassland", depth: 0, temp: 0.5, season: 0, moist: 0.6, alt: 0.05, slope: 0, soil: 0.5 };
  assert.ok( canLiveOn( fish, sea ) && canLiveOn( fish, shallows ) && !canLiveOn( fish, land ) );
  assert.ok( !canLiveOn( deer, sea ) && !canLiveOn( deer, shallows ) && canLiveOn( deer, land ) );
  assert.ok( canLiveOn( whale, sea ) && canLiveOn( whale, land ) );
  assert.ok( canLiveOn( deer, ice ) && canLiveOn( fish, ice ) );
  assert.equal( habitatRisks( fish, land, true ).suffocation, 1 );
  assert.equal( habitatRisks( deer, shallows, true ).drowning, 1 );
} );

test( "a true burrower hides from hunters, others don't", async () => {
  const { burrowRefuge, defenceOf } = await import( "../src/sim/ecology.js" );
  const ga = ( name ) => Float32Array.from( geneArray( presetGenes( name ) ) );
  const loam = { soil: 0.8, cover: 0.5 };
  const rock = { soil: 0, cover: 0.5 };
  assert.equal( burrowRefuge( ga( "Generalist" ), loam ), 0 );
  assert.ok( burrowRefuge( ga( "Digger" ), rock ) >= 9, "a burrow helps on thin soil too" );
  assert.ok( burrowRefuge( ga( "Digger" ), loam ) > burrowRefuge( ga( "Digger" ), rock ) );
  // the digger is small and short-legged: without its burrow it would be easier prey than the generalist
  assert.ok( defenceOf( ga( "Digger" ), loam ) > defenceOf( ga( "Generalist" ), loam ) );
} );
