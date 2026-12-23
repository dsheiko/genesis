/**
 * The board: a 2.5D isometric canvas of hex columns drawn back to front, with
 * props for food and cover, pieces for species and static change overlays.
 * Re-rendered once per run, and on pan, zoom or layer change; never per frame.
 */
import { shade, mix, poly, drawPiece } from "./figure.js";

export const COLS = 48;
export const ROWS = 32;
const SQUASH = 0.58;
const SQRT3 = Math.sqrt( 3 );

export const BIOME_COLORS = {
  ocean: "#2f6f93",
  shallows: "#58a9bd",
  seaIce: "#d9ebf0",
  polarIce: "#f3f7f8",
  tundra: "#a7b096",
  coldForest: "#4f7b5c",
  grassland: "#a9c466",
  forest: "#5f9b4b",
  rainforest: "#2f7d47",
  desert: "#e0c17c",
  mountains: "#8e877b",
  snowPeaks: "#eceeee",
};

function clamp( v, lo, hi ) {
  return Math.max( lo, Math.min( hi, v ) );
}

function ramp( stops, t ) {
  t = clamp( t, 0, 1 ) * ( stops.length - 1 );
  const i = Math.min( stops.length - 2, Math.floor( t ) );
  return mix( stops[ i ], stops[ i + 1 ], t - i );
}

const TEMP_RAMP = [ "#3b5fc0", "#6fa8dc", "#e9e3c9", "#f0a35a", "#c8452f" ];
const WATER_RAMP = [ "#c9a46a", "#d8cf98", "#86c08f", "#3f9a9a", "#25628a" ];
const FOOD_RAMP = [ "#7a6a55", "#b6a76a", "#8fbf5a", "#3f9a3f", "#1f6e2f" ];

export const LEGENDS = {
  terrain: [ [ "#2f6f93", "Ocean" ], [ "#58a9bd", "Shallows" ], [ "#f3f7f8", "Ice" ], [ "#a7b096", "Tundra" ], [ "#4f7b5c", "Cold forest" ],
    [ "#a9c466", "Grassland" ], [ "#5f9b4b", "Forest" ], [ "#2f7d47", "Rainforest" ], [ "#e0c17c", "Desert" ], [ "#8e877b", "Mountains" ] ],
  temp: [ [ "#3b5fc0", "Freezing" ], [ "#e9e3c9", "Mild" ], [ "#c8452f", "Hot" ] ],
  water: [ [ "#c9a46a", "Dry" ], [ "#86c08f", "Moist" ], [ "#25628a", "Water" ] ],
  food: [ [ "#7a6a55", "Barren" ], [ "#8fbf5a", "Some plants" ], [ "#1f6e2f", "Lush" ] ],
  fit: [ [ "#4cc26a", "Can live here" ], [ "#d9c64a", "Marginal" ], [ "#7d4a4a", "Can't live here" ] ],
};

function layoutBoard( canvas, width ) {
  const s = width / ( COLS * 1.5 + 0.5 );
  const topPad = s * 3.2;
  const height = ( ROWS + 0.5 ) * SQRT3 * s * SQUASH + topPad + s * 1.6;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round( width * dpr );
  canvas.height = Math.round( height * dpr );
  canvas.style.width = width + "px";
  canvas.style.height = height + "px";
  const ctx = canvas.getContext( "2d" );
  ctx.setTransform( dpr, 0, 0, dpr, 0, 0 );
  return { ctx, s, topPad, width, height };
}

function tileGeom( t, L ) {
  const s = L.s;
  const cx = s + t.c * 1.5 * s;
  const cy = L.topPad + ( t.r + ( t.c & 1 ? 0.5 : 0 ) + 0.5 ) * SQRT3 * s * SQUASH;
  const h = t.water ? s * 0.32 : s * 0.55 + t.alt * s * 6.5;
  return { cx, cy, h, top: cy - h };
}

function hexPoints( cx, cy, s ) {
  const pts = [];
  for ( let i = 0; i < 6; i++ ) {
    const a = ( Math.PI / 3 ) * i;
    pts.push( [ cx + Math.cos( a ) * s, cy + Math.sin( a ) * s * SQUASH ] );
  }
  return pts;
}

function drawColumn( ctx, cx, base, top, s, color, alpha ) {
  const topPts = hexPoints( cx, top, s * 0.985 );
  const basePts = hexPoints( cx, base, s * 0.985 );
  ctx.globalAlpha = alpha;
  // three front faces: right-front, front, left-front
  const faceShade = [ 0.68, 0.56, 0.8 ];
  for ( let i = 0; i < 3; i++ ) {
    poly( ctx, [ topPts[ i ], topPts[ i + 1 ], basePts[ i + 1 ], basePts[ i ] ] );
    ctx.fillStyle = shade( color, faceShade[ i ] );
    ctx.fill();
  }
  poly( ctx, topPts );
  ctx.fillStyle = color;
  ctx.fill();
  ctx.globalAlpha = 1;
}

/** Small props show a tile's food and cover: trees, grass, rocks, reeds. */
function drawProps( ctx, t, cx, top, s ) {
  if ( s < 8 ) {
    return;
  }
  const r = t.rand;
  const k = s / 14;
  const spots = [ [ -0.4, -0.15 ], [ 0.35, -0.25 ], [ 0.05, 0.25 ], [ -0.15, 0.05 ] ];
  const at = ( i ) => [ cx + spots[ i ][ 0 ] * s, top + spots[ i ][ 1 ] * s * SQUASH ];

  if ( t.biome === "forest" || t.biome === "coldForest" ) {
    const n = 1 + Math.floor( r * 3 );
    for ( let i = 0; i < n; i++ ) {
      const [ x, y ] = at( i );
      ctx.fillStyle = "#5b4232";
      ctx.fillRect( x - 0.6 * k, y - 2.2 * k, 1.2 * k, 2.2 * k );
      const green = t.biome === "coldForest" ? "#2f5a45" : "#3f7d36";
      ctx.fillStyle = shade( green, 0.85 );
      poly( ctx, [ [ x, y - 9 * k ], [ x + 3.2 * k, y - 2 * k ], [ x - 3.2 * k, y - 2 * k ] ] );
      ctx.fill();
      ctx.fillStyle = shade( green, 1.15 );
      poly( ctx, [ [ x, y - 9 * k ], [ x, y - 2 * k ], [ x - 3.2 * k, y - 2 * k ] ] );
      ctx.fill();
    }
  } else if ( t.biome === "rainforest" ) {
    for ( let i = 0; i < 3; i++ ) {
      const [ x, y ] = at( i );
      ctx.fillStyle = "#5b4232";
      ctx.fillRect( x - 0.5 * k, y - 3 * k, 1 * k, 3 * k );
      ctx.fillStyle = i % 2 ? "#2c6e3a" : "#3b8a45";
      ctx.beginPath();
      ctx.arc( x, y - 4.5 * k, 2.9 * k, 0, Math.PI * 2 );
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.12)";
      ctx.beginPath();
      ctx.arc( x - 0.9 * k, y - 5.4 * k, 1.3 * k, 0, Math.PI * 2 );
      ctx.fill();
    }
  } else if ( t.biome === "grassland" && r > 0.35 ) {
    ctx.strokeStyle = "#6f9a3c";
    ctx.lineWidth = Math.max( 0.8, 0.7 * k );
    for ( let i = 0; i < 2; i++ ) {
      const [ x, y ] = at( i + 1 );
      ctx.beginPath();
      ctx.moveTo( x - 1.5 * k, y );
      ctx.lineTo( x - 2 * k, y - 2.5 * k );
      ctx.moveTo( x, y );
      ctx.lineTo( x, y - 3.2 * k );
      ctx.moveTo( x + 1.5 * k, y );
      ctx.lineTo( x + 2 * k, y - 2.5 * k );
      ctx.stroke();
    }
  } else if ( t.biome === "desert" && r > 0.55 ) {
    const [ x, y ] = at( 1 );
    ctx.fillStyle = "#b89a6a";
    poly( ctx, [ [ x - 2.5 * k, y ], [ x - 1 * k, y - 2.5 * k ], [ x + 2 * k, y - 1.8 * k ], [ x + 2.8 * k, y ] ] );
    ctx.fill();
  } else if ( ( t.biome === "mountains" || t.biome === "tundra" ) && r > 0.4 ) {
    const [ x, y ] = at( 0 );
    ctx.fillStyle = "#6f6a62";
    poly( ctx, [ [ x - 3 * k, y ], [ x - 0.5 * k, y - 3.5 * k ], [ x + 2.5 * k, y ] ] );
    ctx.fill();
    ctx.fillStyle = "#8d887f";
    poly( ctx, [ [ x - 0.5 * k, y - 3.5 * k ], [ x + 2.5 * k, y ], [ x + 0.3 * k, y ] ] );
    ctx.fill();
  } else if ( t.biome === "shallows" && r > 0.6 ) {
    const [ x, y ] = at( 2 );
    ctx.strokeStyle = "#7c9a52";
    ctx.lineWidth = Math.max( 0.8, 0.6 * k );
    ctx.beginPath();
    ctx.moveTo( x - k, y );
    ctx.lineTo( x - 1.4 * k, y - 4 * k );
    ctx.moveTo( x + 0.5 * k, y );
    ctx.lineTo( x + 0.8 * k, y - 3.4 * k );
    ctx.stroke();
  }
}

function drawArrow( ctx, from, to, color, s ) {
  if ( !from || !to ) {
    return;
  }
  const x1 = from.cx;
  const y1 = from.top - s * 0.6;
  const x2 = to.cx;
  const y2 = to.top - s * 0.6;
  const mx = ( x1 + x2 ) / 2;
  const my = Math.min( y1, y2 ) - Math.abs( x2 - x1 ) * 0.22 - s;
  ctx.save();
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(0,0,0,0.35)";
  ctx.lineWidth = s * 0.42;
  ctx.beginPath();
  ctx.moveTo( x1, y1 + 2 );
  ctx.quadraticCurveTo( mx, my + 2, x2, y2 + 2 );
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = s * 0.28;
  ctx.setLineDash( [ s * 0.6, s * 0.35 ] );
  ctx.beginPath();
  ctx.moveTo( x1, y1 );
  ctx.quadraticCurveTo( mx, my, x2, y2 );
  ctx.stroke();
  ctx.setLineDash( [] );
  const ang = Math.atan2( y2 - my, x2 - mx );
  const hl = s * 0.9;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo( x2 + Math.cos( ang ) * hl * 0.4, y2 + Math.sin( ang ) * hl * 0.4 );
  ctx.lineTo( x2 + Math.cos( ang + 2.5 ) * hl, y2 + Math.sin( ang + 2.5 ) * hl );
  ctx.lineTo( x2 + Math.cos( ang - 2.5 ) * hl, y2 + Math.sin( ang - 2.5 ) * hl );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

const PIECE_SPOTS = [
  [ [ 0, 0.05 ] ],
  [ [ -0.32, -0.05 ], [ 0.3, 0.15 ] ],
  [ [ -0.38, -0.12 ], [ 0.34, -0.08 ], [ -0.02, 0.28 ] ],
];

/**
 * Draws the board.
 * tiles: [{ i, c, r, y, rand, biome, temp, moist, water, depth, alt, vegCap, island }]
 * opts:
 *   width, layer: terrain | temp | water | food | fit | lineage | species
 *   fit: number per tile (0..1), for the Fit layer
 *   pieces: array per tile of [{ genes, color, isYours, isRival, pop (0..1) }], at most 3
 *   colonies: Set of tile indices with your colonies (start screen)
 *   colonyGenes: genes for the colony figures
 *   ghost, event: Sets of tile indices for the overlays
 *   arrows: [{ from, to, color }]
 *   highlight: tile index
 */
export function drawBoard( canvas, tiles, opts ) {
  const o = opts || {};
  const L = layoutBoard( canvas, o.width || canvas.parentElement.clientWidth );
  const ctx = L.ctx;
  ctx.clearRect( 0, 0, L.width, L.height );

  const order = tiles.slice().sort( ( a, b ) => ( a.y - b.y ) || ( a.c - b.c ) );
  const geoms = new Array( tiles.length );
  const showPieces = o.layer !== "temp" && o.layer !== "water" && o.layer !== "food" && o.layer !== "fit";

  for ( const t of order ) {
    const gm = tileGeom( t, L );
    geoms[ t.i ] = gm;
    let color = BIOME_COLORS[ t.biome ];
    if ( t.water && t.biome === "ocean" ) {
      color = mix( "#3f86a8", "#1f4f72", clamp( t.depth / 0.3, 0, 1 ) );
    }

    if ( o.layer === "temp" ) {
      color = mix( color, ramp( TEMP_RAMP, t.temp ), 0.82 );
    } else if ( o.layer === "water" ) {
      color = mix( color, ramp( WATER_RAMP, t.water ? 1 : t.moist ), 0.82 );
    } else if ( o.layer === "food" ) {
      color = mix( color, ramp( FOOD_RAMP, t.vegCap ), 0.82 );
    } else if ( o.layer === "fit" && o.fit ) {
      const f = o.fit[ t.i ];
      const tint = f > 0.5 ? "#4cc26a" : f > 0.25 ? "#d9c64a" : "#7d4a4a";
      color = mix( mix( color, "#555555", 0.55 ), tint, f > 0.25 ? 0.35 + f * 0.6 : 0.35 );
    } else if ( o.layer === "lineage" ) {
      const ps = o.pieces && o.pieces[ t.i ];
      const mine = ps && ps.some( ( p ) => p.isYours );
      color = mine ? mix( color, "#f2b134", 0.55 ) : mix( color, "#5a5f63", 0.6 );
    }

    if ( t.water ) {
      // seabed, then a translucent water top
      const bed = gm.cy - L.s * 0.08;
      drawColumn( ctx, gm.cx, gm.cy + L.s * 0.2, bed, L.s, "#4a5a4c", 1 );
      drawColumn( ctx, gm.cx, gm.cy + L.s * 0.2, gm.top, L.s, color, t.biome === "seaIce" ? 0.95 : 0.8 );
      if ( t.biome !== "seaIce" && t.rand > 0.7 ) {
        ctx.strokeStyle = "rgba(255,255,255,0.18)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo( gm.cx - L.s * 0.35, gm.top );
        ctx.lineTo( gm.cx + L.s * 0.15, gm.top );
        ctx.stroke();
      }
    } else {
      drawColumn( ctx, gm.cx, gm.cy + L.s * 0.2, gm.top, L.s, color, 1 );
    }

    if ( o.event && o.event.has( t.i ) ) {
      ctx.save();
      poly( ctx, hexPoints( gm.cx, gm.top, L.s * 0.97 ) );
      ctx.clip();
      ctx.strokeStyle = "rgba(160,200,255,0.5)";
      ctx.lineWidth = 1;
      for ( let i = -2; i < 3; i++ ) {
        ctx.beginPath();
        ctx.moveTo( gm.cx - L.s + i * L.s * 0.45, gm.top + L.s );
        ctx.lineTo( gm.cx + i * L.s * 0.45 + L.s, gm.top - L.s );
        ctx.stroke();
      }
      ctx.restore();
    }

    if ( !o.layer || o.layer === "terrain" || o.layer === "species" || o.layer === "lineage" ) {
      drawProps( ctx, t, gm.cx, gm.top, L.s );
    }

    if ( o.ghost && o.ghost.has( t.i ) ) {
      ctx.save();
      ctx.setLineDash( [ 3, 3 ] );
      ctx.strokeStyle = "#f2b134";
      ctx.lineWidth = 1.4;
      poly( ctx, hexPoints( gm.cx, gm.top, L.s * 0.82 ) );
      ctx.stroke();
      ctx.restore();
    }

    if ( o.colonies && o.colonies.has( t.i ) ) {
      drawPiece( ctx, gm.cx, gm.top + L.s * 0.05, L.s * 1.5, { genes: o.colonyGenes, isYours: true, pop: 0.6 } );
    }

    const ps = o.pieces && o.pieces[ t.i ];
    if ( ps && ps.length && showPieces ) {
      const spots = PIECE_SPOTS[ ps.length - 1 ];
      ps.forEach( ( p, i ) => {
        drawPiece( ctx, gm.cx + spots[ i ][ 0 ] * L.s, gm.top + spots[ i ][ 1 ] * L.s * SQUASH * 2, L.s, p );
      } );
    }

    if ( o.highlight === t.i ) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      poly( ctx, hexPoints( gm.cx, gm.top, L.s ) );
      ctx.stroke();
    }
  }

  if ( o.arrows ) {
    o.arrows.forEach( ( a ) => drawArrow( ctx, geoms[ a.from ], geoms[ a.to ], a.color, L.s ) );
  }

  return { L, geoms };
}

/** Finds the tile whose top face is under the point (canvas-local coordinates). */
export function pickTile( tiles, info, px, py ) {
  const s = info.L.s;
  let best = -1;
  let bestD = Infinity;
  for ( const t of tiles ) {
    const gm = info.geoms[ t.i ];
    const dx = px - gm.cx;
    const dy = ( py - gm.top ) / SQUASH;
    const d = dx * dx + dy * dy;
    if ( d < bestD && d < s * s ) {
      bestD = d;
      best = t.i;
    }
  }
  return best;
}
