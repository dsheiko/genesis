import { test } from "node:test";
import assert from "node:assert/strict";
import { BASE_GENES, GENE_KEYS, presetGenes } from "../src/sim/genome.js";
import { drawFigure } from "../src/board/figure.js";

/** A 2D context that records every call and style change instead of drawing. */
function recorder() {
  const log = [];
  const gradient = () => ( { addColorStop: ( ...a ) => log.push( [ "stop", ...a ] ) } );
  return {
    log,
    ctx: new Proxy( {}, {
      get( _, name ) {
        if ( name === "createLinearGradient" ) {
          return ( ...a ) => {
            log.push( [ name, ...a ] );
            return gradient();
          };
        }
        return ( ...a ) => log.push( [ name, ...a ] );
      },
      set( _, name, value ) {
        log.push( [ "set:" + String( name ), typeof value === "object" ? "gradient" : value ] );
        return true;
      },
    } ),
  };
}

/** Card portraits draw at about 7 px per figure unit. */
const UNIT = 7;

function render( g, color ) {
  const r = recorder();
  drawFigure( r.ctx, 200, 200, UNIT, g, color );
  return r.log;
}

/**
 * How visibly two drawings differ: Infinity when the drawing changed shape (other calls, more
 * spots, another color), else the largest move of any coordinate, in pixels.
 */
function pixelDiff( a, b ) {
  if ( a.length !== b.length ) {
    return Infinity;
  }
  let d = 0;
  for ( let i = 0; i < a.length; i++ ) {
    if ( a[ i ].length !== b[ i ].length || a[ i ][ 0 ] !== b[ i ][ 0 ] ) {
      return Infinity;
    }
    for ( let j = 1; j < a[ i ].length; j++ ) {
      const x = a[ i ][ j ];
      const y = b[ i ][ j ];
      if ( typeof x === "number" ) {
        d = Math.max( d, Math.abs( x - y ) );
      } else if ( x !== y ) {
        return Infinity;
      }
    }
  }
  return d;
}

// The run report lists every gene mean that moved by 3 or more: each of those must show.
test( "every gene that moves by 4 changes the drawn figure", () => {
  const bases = [ BASE_GENES, presetGenes( "Runner" ), presetGenes( "Swimmer" ), presetGenes( "Digger" ), presetGenes( "Armoured grazer" ) ];
  for ( const base of bases ) {
    for ( const key of GENE_KEYS ) {
      for ( const from of [ 10, 30, 50, 70, 90 ] ) {
        const a = Object.assign( {}, base, { [ key ]: from } );
        const b = Object.assign( {}, a, { [ key ]: from + 4 } );
        const d = pixelDiff( render( a, "#7aa35c" ), render( b, "#7aa35c" ) );
        assert.ok( d >= 1, `${ key } ${ from } → ${ from + 4 } moves the figure only ${ d.toFixed( 2 ) } px` );
      }
    }
  }
} );

test( "the changes from a real run report all show", () => {
  // Phractophagus, Hunter D, Grazer C, E and G from one report
  const cases = [
    [ { metab: 33, waterRet: 38, brood: 30 }, { metab: 46, waterRet: 34, brood: 34 } ],
    [ { diet: 80, climb: 57 }, { diet: 74, climb: 53 } ],
    [ { lungs: 41, camo: 27 }, { lungs: 46, camo: 31 } ],
    [ { brood: 46, swim: 18 }, { brood: 41, swim: 22 } ],
    [ { lungs: 81 }, { lungs: 84 } ],
  ];
  for ( const [ before, after ] of cases ) {
    for ( const key of Object.keys( before ) ) {
      const a = Object.assign( {}, BASE_GENES, before );
      const b = Object.assign( {}, a, { [ key ]: after[ key ] } );
      const d = pixelDiff( render( a, "#c9a46a" ), render( b, "#c9a46a" ) );
      assert.ok( d >= 1, `${ key } ${ before[ key ] } → ${ after[ key ] } moves the figure only ${ d.toFixed( 2 ) } px` );
    }
  }
} );

/** The high-detail render of large portraits: what the species card compares side by side. */
function renderHigh( g ) {
  const r = recorder();
  drawFigure( r.ctx, 200, 200, UNIT, g, "#c9a46a", { detail: "high" } );
  return r.log;
}

/** How many drawing calls of each kind: a change in any count is a part added or taken away. */
function counts( log ) {
  const c = {};
  log.forEach( ( e ) => {
    c[ e[ 0 ] ] = ( c[ e[ 0 ] ] || 0 ) + 1;
  } );
  return c;
}

// In the detail layer a gene step of 8 must show as at least 2 px, or as parts you can count.
test( "the detail layer shows a gene step of 8 clearly", () => {
  for ( const key of GENE_KEYS ) {
    for ( const from of [ 20, 50, 80 ] ) {
      const a = Object.assign( {}, BASE_GENES, { [ key ]: from } );
      const b = Object.assign( {}, a, { [ key ]: from + 8 } );
      const d = pixelDiff( renderHigh( a ), renderHigh( b ) );
      assert.ok( d >= 2, `${ key } ${ from } → ${ from + 8 } moves the detailed figure only ${ d.toFixed( 2 ) } px` );
    }
  }
} );

// The genes the detail layer draws as countable parts: a step of 8 adds some.
test( "coat, metabolism, lungs, armour and senses add countable parts", () => {
  for ( const key of [ "coat", "metab", "lungs", "armour", "senses" ] ) {
    const a = Object.assign( {}, BASE_GENES, { [ key ]: 40 } );
    const b = Object.assign( {}, a, { [ key ]: 48 } );
    const ca = counts( renderHigh( a ) );
    const cb = counts( renderHigh( b ) );
    assert.ok( ( cb.stroke || 0 ) + ( cb.fill || 0 ) > ( ca.stroke || 0 ) + ( ca.fill || 0 ), `${ key } 40 → 48 adds no parts` );
  }
} );

test( "board sprites stay without the detail layer", () => {
  assert.deepEqual( render( BASE_GENES, "#c9a46a" ), ( () => {
    const r = recorder();
    drawFigure( r.ctx, 200, 200, UNIT, BASE_GENES, "#c9a46a", { detail: "low" } );
    return r.log;
  } )() );
} );
