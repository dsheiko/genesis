import { test } from "node:test";
import assert from "node:assert/strict";
import { presetGenes, BASE_GENES, GENE_KEYS } from "../src/sim/genome.js";
import { createPhenotype, ramp } from "../src/board/phenotype.js";
import { figureBounds } from "../src/board/figure.js";

const genes = ( over ) => Object.assign( {}, BASE_GENES, over );

test( "presets grow into their own body plans", () => {
  assert.equal( createPhenotype( presetGenes( "Generalist" ) ).archetype, "generalist" );
  assert.equal( createPhenotype( presetGenes( "Runner" ) ).archetype, "runner" );
  assert.equal( createPhenotype( presetGenes( "Swimmer" ) ).archetype, "swimmer" );
  assert.equal( createPhenotype( presetGenes( "Digger" ) ).archetype, "burrower" );
  assert.equal( createPhenotype( presetGenes( "Armoured grazer" ) ).archetype, "armoured" );
} );

test( "swimming stretches the body, shrinks legs to flippers and adds a fluke", () => {
  const p = createPhenotype( genes( { swim: 95, limbs: 30 } ) );
  const base = createPhenotype( BASE_GENES );
  assert.equal( p.legs.foot, "flipper" );
  assert.equal( p.tail.kind, "fluke" );
  assert.ok( p.body.length > base.body.length );
  assert.ok( p.legs.length < base.legs.length );
  assert.ok( p.surface.dorsalFin > 0 );
  assert.equal( p.neck.length, 0 );
} );

test( "digging gives thick clawed forelimbs and a low head", () => {
  const p = createPhenotype( genes( { dig: 95, limbs: 20 } ) );
  assert.ok( p.legs.front > 1.4 );
  assert.ok( p.legs.claws > 0.9 );
  assert.ok( p.neck.drop > 0.25 );
  assert.ok( p.body.shoulder > 0.9 );
} );

test( "long limbs tuck the belly unless the animal is fat", () => {
  assert.ok( createPhenotype( genes( { limbs: 95, fat: 10 } ) ).body.tuck > 0.8 );
  assert.ok( createPhenotype( genes( { limbs: 95, fat: 95 } ) ).body.tuck < 0.1 );
} );

test( "traits ramp in, so a small gene step is a small visual step", () => {
  assert.equal( ramp( 40, 45, 90 ), 0 );
  assert.equal( ramp( 100, 45, 90 ), 1 );
  for ( const key of GENE_KEYS ) {
    for ( let v = 0; v < 100; v += 1 ) {
      const a = createPhenotype( genes( { [ key ]: v } ) );
      const b = createPhenotype( genes( { [ key ]: v + 1 } ) );
      assert.ok( Math.abs( a.body.length - b.body.length ) < 0.5, `${ key } ${ v } body length jumps` );
      assert.ok( Math.abs( a.legs.length - b.legs.length ) < 0.5, `${ key } ${ v } leg length jumps` );
      assert.ok( Math.abs( a.head.ear - b.head.ear ) < 0.3, `${ key } ${ v } ear jumps` );
    }
  }
} );

test( "every genome fits the board sprite box", () => {
  // SPRITE_X, SPRITE_W - SPRITE_X and SPRITE_Y in figure.js
  let seed = 7;
  const rnd = () => {
    seed = ( seed * 16807 ) % 2147483647;
    return seed / 2147483647;
  };
  for ( let i = 0; i < 3000; i++ ) {
    const g = {};
    GENE_KEYS.forEach( ( k ) => {
      g[ k ] = rnd() < 0.3 ? ( rnd() < 0.5 ? 0 : 100 ) : rnd() * 100;
    } );
    const b = figureBounds( g );
    assert.ok( b.minX >= -31 && b.maxX <= 34 && b.minY >= -42, JSON.stringify( b ) );
  }
} );
