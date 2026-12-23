/**
 * Seeded PRNG (mulberry32) with a serialisable state, plus noise helpers.
 * Everything random in the simulation goes through an Rng so the same seed,
 * settings and run lengths always give the same history.
 */

export class Rng {
  constructor( seed ) {
    this.s = seed >>> 0;
  }

  /** Uniform float in [0, 1). */
  next() {
    this.s = ( this.s + 0x6D2B79F5 ) >>> 0;
    let t = this.s;
    t = Math.imul( t ^ ( t >>> 15 ), t | 1 );
    t ^= t + Math.imul( t ^ ( t >>> 7 ), t | 61 );
    return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;
  }

  /** Integer in [0, n). */
  int( n ) {
    return Math.floor( this.next() * n );
  }

  /** Float in [a, b). */
  range( a, b ) {
    return a + ( b - a ) * this.next();
  }

  chance( p ) {
    return this.next() < p;
  }

  pick( arr ) {
    return arr[ Math.floor( this.next() * arr.length ) ];
  }

  /** Standard normal via Box-Muller. */
  gauss() {
    const u = 1 - this.next();
    const v = this.next();
    return Math.sqrt( -2 * Math.log( u ) ) * Math.cos( 2 * Math.PI * v );
  }

  shuffle( arr ) {
    for ( let i = arr.length - 1; i > 0; i-- ) {
      const j = Math.floor( this.next() * ( i + 1 ) );
      const t = arr[ i ];
      arr[ i ] = arr[ j ];
      arr[ j ] = t;
    }
    return arr;
  }

  get state() {
    return this.s;
  }

  set state( v ) {
    this.s = v >>> 0;
  }
}

/** Mixes several integers into one 32-bit seed. */
export function mixSeed( ...parts ) {
  let h = 2166136261;
  for ( const p of parts ) {
    h = Math.imul( h ^ ( p | 0 ), 16777619 );
    h ^= h >>> 13;
  }
  return h >>> 0;
}

export function hash2( x, y, seed ) {
  let h = ( x * 374761393 + y * 668265263 + seed * 2147483647 ) | 0;
  h = Math.imul( h ^ ( h >>> 13 ), 1274126177 );
  h ^= h >>> 16;
  return ( h >>> 0 ) / 4294967296;
}

function smooth( t ) {
  return t * t * ( 3 - 2 * t );
}

export function valueNoise( x, y, seed ) {
  const xi = Math.floor( x );
  const yi = Math.floor( y );
  const xf = smooth( x - xi );
  const yf = smooth( y - yi );
  const a = hash2( xi, yi, seed );
  const b = hash2( xi + 1, yi, seed );
  const c = hash2( xi, yi + 1, seed );
  const d = hash2( xi + 1, yi + 1, seed );
  return a + ( b - a ) * xf + ( c - a ) * yf + ( a - b - c + d ) * xf * yf;
}

/** Fractal value noise in [0, 1]. */
export function fbm( x, y, seed ) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for ( let i = 0; i < 4; i++ ) {
    sum += amp * valueNoise( x * freq, y * freq, seed + i * 101 );
    amp *= 0.5;
    freq *= 2;
  }
  return sum / 0.9375;
}

export function clamp( v, lo, hi ) {
  return v < lo ? lo : v > hi ? hi : v;
}
