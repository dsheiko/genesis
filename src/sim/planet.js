/**
 * The planet: a 48 x 32 hex board with numeric tile fields.
 * Columns are hex columns; odd columns sit half a tile lower ("odd-q").
 *
 * makePlanet() builds the static fields (elevation, base temperature and moisture,
 * soil, slope). applyClimate() derives the fields that change with the climate:
 * temperature, moisture, water, biome, vegetation capacity, cover and islands.
 * Organisms respond to the fields; biomes are only labels and colours.
 */
import { Rng, fbm, hash2, clamp, mixSeed } from "./rng.js";

export const COLS = 48;
export const ROWS = 32;
export const TILE_COUNT = COLS * ROWS;

/** Temperature field (0..1) to °C. */
export function toCelsius( t ) {
  return -25 + t * 55;
}
export const DEG = 1 / 55;

/** One elevation unit in metres, for sea-level reports. */
export const ELEV_METRES = 2000;

export const BIOME_LABELS = {
  ocean: "Ocean",
  shallows: "Shallows",
  seaIce: "Sea ice",
  polarIce: "Polar ice",
  tundra: "Tundra",
  coldForest: "Cold forest",
  grassland: "Grassland",
  forest: "Forest",
  rainforest: "Rainforest",
  desert: "Desert",
  mountains: "Mountains",
  snowPeaks: "Snow peaks",
};

const BIOME_VEG = {
  ocean: 0.14, shallows: 0.6, seaIce: 0.03, polarIce: 0.02, tundra: 0.3, coldForest: 0.6,
  grassland: 0.8, forest: 0.8, rainforest: 0.95, desert: 0.12, mountains: 0.22, snowPeaks: 0.03,
};

const BIOME_COVER = {
  ocean: 0.15, shallows: 0.35, seaIce: 0, polarIce: 0, tundra: 0.1, coldForest: 0.6,
  grassland: 0.2, forest: 0.75, rainforest: 0.9, desert: 0.08, mountains: 0.45, snowPeaks: 0.1,
};

/** Share of a tile's plant food that grows up in the canopy, reachable by climbers. */
const BIOME_CANOPY = {
  coldForest: 0.35, forest: 0.45, rainforest: 0.6,
};

export const PLANET_PRESETS = {
  "Earth-like": { temp: 50, moisture: 50, sea: 50, relief: 50, vegetation: 50, seasons: 45, radiation: 30 },
  "Ice world": { temp: 12, moisture: 42, sea: 38, relief: 55, vegetation: 30, seasons: 60, radiation: 30 },
  "Desert planet": { temp: 68, moisture: 12, sea: 22, relief: 45, vegetation: 25, seasons: 40, radiation: 35 },
  "Archipelago": { temp: 58, moisture: 62, sea: 88, relief: 60, vegetation: 60, seasons: 35, radiation: 30 },
  "Hothouse": { temp: 85, moisture: 78, sea: 66, relief: 40, vegetation: 80, seasons: 20, radiation: 40 },
};

export const PLANET_SLIDERS = [
  [ "temp", "Temperature", "cold", "hot" ],
  [ "moisture", "Moisture", "dry", "wet" ],
  [ "sea", "Sea level", "low", "high" ],
  [ "relief", "Relief", "flat", "rugged" ],
  [ "vegetation", "Vegetation", "sparse", "dense" ],
  [ "seasons", "Seasons", "none", "harsh" ],
  [ "radiation", "Radiation", "low", "high" ],
];

export function tileIndex( c, r ) {
  return r * COLS + c;
}

/** Neighbour list of every tile (odd-q offset hexes). */
function buildNeighbours() {
  const out = [];
  for ( let i = 0; i < TILE_COUNT; i++ ) {
    const c = i % COLS;
    const r = Math.floor( i / COLS );
    const odd = c & 1;
    const d = odd
      ? [ [ 1, 0 ], [ 1, 1 ], [ 0, 1 ], [ -1, 1 ], [ -1, 0 ], [ 0, -1 ] ]
      : [ [ 1, -1 ], [ 1, 0 ], [ 0, 1 ], [ -1, 0 ], [ -1, -1 ], [ 0, -1 ] ];
    const list = [];
    for ( const [ dc, dr ] of d ) {
      const cc = c + dc;
      const rr = r + dr;
      if ( cc >= 0 && cc < COLS && rr >= 0 && rr < ROWS ) {
        list.push( tileIndex( cc, rr ) );
      }
    }
    out.push( Int16Array.from( list ) );
  }
  return out;
}

export const NEIGHBOURS = buildNeighbours();

/** Hex distance in tiles between two tile indices. */
export function hexDistance( a, b ) {
  const ac = a % COLS;
  const ar = Math.floor( a / COLS );
  const bc = b % COLS;
  const br = Math.floor( b / COLS );
  // odd-q to cube
  const ax = ac;
  const az = ar - ( ac - ( ac & 1 ) ) / 2;
  const bx = bc;
  const bz = br - ( bc - ( bc & 1 ) ) / 2;
  const dx = ax - bx;
  const dz = az - bz;
  const dy = -dx - dz;
  return Math.max( Math.abs( dx ), Math.abs( dy ), Math.abs( dz ) );
}

function blob( x, y, cx, cy, rx, ry ) {
  const dx = ( x - cx ) / rx;
  const dy = ( y - cy ) / ry;
  return clamp( 1 - ( dx * dx + dy * dy ), 0, 1 );
}

/**
 * Planet settings are sliders from 0 to 100: temp, moisture, sea, relief,
 * vegetation, seasons, radiation, plus a seed.
 */
export function planetParams( s ) {
  return {
    seed: s.seed,
    tempOffset: ( s.temp - 50 ) / 100 * 0.7,
    moistOffset: ( s.moisture - 50 ) / 100 * 0.7,
    seaLevel: 0.37 + s.sea / 100 * 0.2,
    relief: 0.4 + s.relief / 100 * 1.2,
    vegFactor: clamp( 1 + ( s.vegetation - 50 ) / 50 * 0.35, 0.4, 1.5 ),
    seasons: s.seasons / 100,
    radiation: s.radiation,
  };
}

export function makePlanet( settings ) {
  const p = planetParams( settings );
  const seed = p.seed;
  const rng = new Rng( mixSeed( seed, 17 ) );

  // continents: a few large masses and some islands, placed by the seed
  const masses = [];
  const big = 2 + rng.int( 2 );
  for ( let i = 0; i < big; i++ ) {
    masses.push( { cx: rng.range( 8, COLS - 8 ), cy: rng.range( 8, ROWS - 8 ), rx: rng.range( 8, 15 ), ry: rng.range( 6, 11 ), k: 1 } );
  }
  const small = 2 + rng.int( 4 );
  for ( let i = 0; i < small; i++ ) {
    masses.push( { cx: rng.range( 2, COLS - 2 ), cy: rng.range( 2, ROWS - 2 ), rx: rng.range( 2.5, 5.5 ), ry: rng.range( 2.5, 5 ), k: 0.85 } );
  }
  const ridges = [];
  for ( let i = 0; i < 1 + rng.int( 2 ); i++ ) {
    const m = masses[ i % big ];
    ridges.push( { cx: m.cx + rng.range( -4, 4 ), cy: m.cy + rng.range( -3, 3 ), rx: rng.range( 2, 4 ), ry: rng.range( 4, 7 ) } );
  }
  const deserts = [];
  for ( let i = 0; i < 1 + rng.int( 2 ); i++ ) {
    deserts.push( { cx: rng.range( 6, COLS - 6 ), cy: rng.pick( [ rng.range( 7, 12 ), rng.range( 20, 25 ) ] ), rx: rng.range( 5, 9 ), ry: rng.range( 3, 6 ) } );
  }

  const tiles = [];
  for ( let i = 0; i < TILE_COUNT; i++ ) {
    const c = i % COLS;
    const r = Math.floor( i / COLS );
    const x = c;
    const y = r + ( c & 1 ? 0.5 : 0 );
    const n = fbm( x / 9, y / 9, seed );
    const n2 = fbm( x / 5, y / 5, seed + 7 );

    let mask = 0;
    for ( const m of masses ) {
      mask = Math.max( mask, blob( x, y, m.cx, m.cy, m.rx, m.ry ) * m.k );
    }
    let e = 0.22 + 0.55 * mask + ( n - 0.5 ) * 0.42 * p.relief + ( n2 - 0.5 ) * 0.08;
    for ( const rd of ridges ) {
      e += blob( x, y, rd.cx, rd.cy, rd.rx, rd.ry ) * 0.28 * p.relief;
    }
    // fade the board edge into ocean so land doesn't end at the frame
    const edge = Math.min( c, COLS - 1 - c, r, ROWS - 1 - r );
    if ( edge < 2 ) {
      e -= ( 2 - edge ) * 0.05;
    }

    const lat = ( y - ROWS / 2 + 0.25 ) / ( ROWS / 2 );
    const above = Math.max( 0, e - p.seaLevel );
    const latTerm = -Math.abs( lat ) * 1.12;
    const tempRest = 1.02 - above * 1.3 + p.tempOffset + ( n2 - 0.5 ) * 0.1;

    let moist = fbm( x / 7, y / 7, seed + 31 ) * 1.1 - 0.02;
    for ( const d of deserts ) {
      moist -= blob( x, y, d.cx, d.cy, d.rx, d.ry ) * 0.6;
    }
    // the equator is wetter, the subtropics drier
    moist += 0.12 * Math.cos( lat * Math.PI * 1.5 ) - 0.04;
    moist += p.moistOffset;

    const soil = clamp( fbm( x / 4, y / 4, seed + 57 ) * 1.2 - above * 1.6, 0, 1 );

    tiles.push( {
      i, c, r, x, y, e, lat, above, latTerm, tempRest,
      baseMoist: moist,
      soil,
      slope: 0,
      rand: hash2( c, r, seed + 999 ),
      // dynamic fields, set by applyClimate
      temp: 0, moist: 0, season: 0, water: false, depth: 0, alt: 0,
      biome: "ocean", vegCap: 0, canopy: 0, cover: 0, light: 1 - Math.abs( lat ) * 0.5,
      island: false, region: 0,
    } );
  }

  for ( const t of tiles ) {
    let s = 0;
    for ( const j of NEIGHBOURS[ t.i ] ) {
      s = Math.max( s, Math.abs( t.e - tiles[ j ].e ) );
    }
    t.slope = clamp( s * 4, 0, 1 );
  }

  const planet = { settings: { ...settings }, params: p, tiles, cols: COLS, rows: ROWS, seaLevel: p.seaLevel, landRegions: 0 };
  applyClimate( planet, null );
  return planet;
}

export const NO_CLIMATE = { dTemp: 0, seaOffset: 0, gradient: 1, seasonN: 1, seasonS: 1, regional: [] };

/**
 * Derives the climate-dependent fields of every tile.
 * `cl` comes from climate.climateAt(): global temperature change, sea-level offset,
 * pole-to-equator gradient, seasonal strength per hemisphere and regional anomalies.
 */
export function applyClimate( planet, cl ) {
  const c = cl || NO_CLIMATE;
  const p = planet.params;
  const sea = p.seaLevel + c.seaOffset;
  planet.seaLevel = sea;

  for ( const t of planet.tiles ) {
    let temp = 1.02 + t.latTerm * c.gradient + ( t.tempRest - 1.02 ) + c.dTemp;
    let moist = t.baseMoist;
    for ( const rg of c.regional ) {
      const dx = t.x - rg.cx;
      const dy = t.y - rg.cy;
      const d2 = ( dx * dx + dy * dy ) / ( rg.radius * rg.radius );
      if ( d2 < 1 ) {
        const f = 1 - d2;
        temp += rg.dTemp * f;
        moist += rg.dMoist * f;
      }
    }
    temp = clamp( temp, 0, 1 );
    moist = clamp( moist, 0, 1 );
    const hemi = t.lat < 0 ? c.seasonN : c.seasonS;
    t.season = p.seasons * 0.2 * Math.abs( t.lat ) * hemi;
    t.temp = temp;
    t.moist = moist;
    t.water = t.e < sea;
    t.depth = t.water ? sea - t.e : 0;
    t.alt = Math.max( 0, t.e - sea );

    let biome;
    if ( t.water ) {
      if ( temp < 0.06 ) {
        biome = "seaIce";
      } else if ( t.depth < 0.06 ) {
        biome = "shallows";
      } else {
        biome = "ocean";
      }
    } else if ( temp < 0.12 ) {
      biome = "polarIce";
    } else if ( t.above > 0.3 ) {
      biome = temp < 0.38 ? "snowPeaks" : "mountains";
    } else if ( temp < 0.3 ) {
      biome = "tundra";
    } else if ( temp < 0.44 ) {
      biome = moist > 0.42 ? "coldForest" : "tundra";
    } else if ( moist < 0.3 ) {
      biome = "desert";
    } else if ( moist < 0.5 ) {
      biome = "grassland";
    } else if ( temp > 0.72 && moist > 0.62 ) {
      biome = "rainforest";
    } else {
      biome = "forest";
    }
    t.biome = biome;
    // warmth and water make plants grow; the biome sets the base
    const growth = t.water ? 1 : clamp( 0.35 + temp * 0.9, 0, 1.15 ) * clamp( 0.45 + moist * 0.8, 0, 1.15 );
    t.vegCap = clamp( BIOME_VEG[ biome ] * p.vegFactor * growth, 0, 1.3 );
    t.cover = BIOME_COVER[ biome ];
    t.canopy = BIOME_CANOPY[ biome ] || 0;
  }

  markIslands( planet );
  return planet;
}

/** Land regions by flood fill; small ones are islands. Sea ice doesn't connect land. */
function markIslands( planet ) {
  const tiles = planet.tiles;
  const region = new Int16Array( TILE_COUNT ).fill( -1 );
  let n = 0;
  const sizes = [];
  for ( const t of tiles ) {
    if ( t.water || region[ t.i ] >= 0 ) {
      continue;
    }
    const stack = [ t.i ];
    region[ t.i ] = n;
    let size = 0;
    while ( stack.length ) {
      const i = stack.pop();
      size++;
      for ( const j of NEIGHBOURS[ i ] ) {
        if ( region[ j ] < 0 && !tiles[ j ].water ) {
          region[ j ] = n;
          stack.push( j );
        }
      }
    }
    sizes.push( size );
    n++;
  }
  for ( const t of tiles ) {
    t.region = region[ t.i ];
    t.island = t.region >= 0 && sizes[ t.region ] < 45;
  }
  planet.landRegions = sizes.filter( ( s ) => s >= 4 ).length;
  planet.regionSizes = sizes;
}

const ROW_NAMES = [ "north", "", "south" ];
const COL_NAMES = [ "west", "", "east" ];

/** "the north-west", "the centre", "the east" */
export function regionName( c, r ) {
  const rn = ROW_NAMES[ Math.min( 2, Math.floor( r / ( ROWS / 3 ) ) ) ];
  const cn = COL_NAMES[ Math.min( 2, Math.floor( c / ( COLS / 3 ) ) ) ];
  if ( !rn && !cn ) {
    return "the centre";
  }
  return "the " + [ rn, cn ].filter( Boolean ).join( "-" );
}

/** The most common biome label and the region of a set of tiles. */
export function describeArea( planet, idxs ) {
  if ( !idxs.length ) {
    return "";
  }
  const counts = {};
  let sc = 0;
  let sr = 0;
  let islands = 0;
  for ( const i of idxs ) {
    const t = planet.tiles[ i ];
    counts[ t.biome ] = ( counts[ t.biome ] || 0 ) + 1;
    sc += t.c;
    sr += t.r;
    if ( t.island ) {
      islands++;
    }
  }
  const biome = Object.keys( counts ).sort( ( a, b ) => counts[ b ] - counts[ a ] )[ 0 ];
  const where = regionName( sc / idxs.length, sr / idxs.length );
  const isle = islands > idxs.length / 2 ? " islands" : "";
  return `${ BIOME_LABELS[ biome ].toLowerCase() }${ isle } of ${ where }`;
}
