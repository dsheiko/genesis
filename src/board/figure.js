/**
 * Procedural figures built from genes. The board, the cards and the start screen all draw
 * from this one function, so a figure always matches its genes. Genes become anatomy in
 * phenotype.js; this file only draws anatomy: smooth d3-shape curves on Canvas 2D, in the
 * layer order of docs/generate-svg.md.
 */
import { line, curveCatmullRom, curveCatmullRomClosed } from "d3-shape";
import { createPhenotype } from "./phenotype.js";

const SQUASH = 0.58;

function clamp( v, lo, hi ) {
  return Math.max( lo, Math.min( hi, v ) );
}

export function hexToRgb( hex ) {
  const n = parseInt( hex.slice( 1 ), 16 );
  return [ ( n >> 16 ) & 255, ( n >> 8 ) & 255, n & 255 ];
}

function rgb( a ) {
  return "rgb(" + a.map( ( v ) => Math.round( clamp( v, 0, 255 ) ) ).join( "," ) + ")";
}

export function shade( hex, f ) {
  return rgb( hexToRgb( hex ).map( ( v ) => v * f ) );
}

export function mix( hexA, hexB, t ) {
  const a = hexToRgb( hexA );
  const b = hexToRgb( hexB );
  return "#" + a.map( ( v, i ) => Math.round( v + ( b[ i ] - v ) * t ).toString( 16 ).padStart( 2, "0" ) ).join( "" );
}

export function poly( ctx, pts ) {
  ctx.beginPath();
  ctx.moveTo( pts[ 0 ][ 0 ], pts[ 0 ][ 1 ] );
  for ( let i = 1; i < pts.length; i++ ) {
    ctx.lineTo( pts[ i ][ 0 ], pts[ i ][ 1 ] );
  }
  ctx.closePath();
}

/**
 * Draws a side-view figure from genes. (x, y) is the ground point under the body,
 * unit = pixels per figure unit; the figure is about 30 units wide.
 * opts.detail: "high" adds the detail layer of large portraits (drawDetail).
 */
export function drawFigure( ctx, x, y, unit, g, color, opts ) {
  drawPhenotype( ctx, x, y, unit, createPhenotype( g ), color, opts );
}

const closedCurve = line().curve( curveCatmullRomClosed.alpha( 0.5 ) );
const openCurve = line().curve( curveCatmullRom.alpha( 0.5 ) );

/** Starts a path along a smooth closed curve through pts. */
function smooth( ctx, pts ) {
  ctx.beginPath();
  closedCurve.context( ctx )( pts );
}

function smoothOpen( ctx, pts ) {
  ctx.beginPath();
  openCurve.context( ctx )( pts );
}

function gauss( t, at, width ) {
  const d = ( t - at ) / width;
  return Math.exp( -d * d );
}

function smoothstep( t ) {
  const c = clamp( t, 0, 1 );
  return c * c * ( 3 - 2 * c );
}

/** Outline of a stroke that thins from w0 to w1 along a centre line. */
function taper( pts, w0, w1 ) {
  const left = [];
  const right = [];
  const n = pts.length;
  for ( let i = 0; i < n; i++ ) {
    const a = pts[ Math.max( 0, i - 1 ) ];
    const b = pts[ Math.min( n - 1, i + 1 ) ];
    const len = Math.hypot( b[ 0 ] - a[ 0 ], b[ 1 ] - a[ 1 ] ) || 1;
    const nx = -( b[ 1 ] - a[ 1 ] ) / len;
    const ny = ( b[ 0 ] - a[ 0 ] ) / len;
    const w = ( w0 + ( w1 - w0 ) * ( i / ( n - 1 ) ) ) / 2;
    left.push( [ pts[ i ][ 0 ] + nx * w, pts[ i ][ 1 ] + ny * w ] );
    right.push( [ pts[ i ][ 0 ] - nx * w, pts[ i ][ 1 ] - ny * w ] );
  }
  return left.concat( right.reverse() );
}

/**
 * Parts drawn as one shape: every part's outline first, then every fill on top, so lines
 * where parts overlap disappear and only the outer silhouette keeps its outline.
 */
function silhouette( ctx, parts, fill, outline, lw ) {
  ctx.strokeStyle = outline;
  ctx.lineWidth = lw * 2;
  parts.forEach( ( p ) => {
    smooth( ctx, p );
    ctx.stroke();
  } );
  ctx.fillStyle = fill;
  parts.forEach( ( p ) => {
    smooth( ctx, p );
    ctx.fill();
  } );
}

function detail( ctx, pts, fill, outline, lw ) {
  smooth( ctx, pts );
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.lineWidth = lw;
  ctx.stroke();
}

/** Deterministic 0..1 noise per index, for spot layouts. */
function hash( i ) {
  const s = Math.sin( i * 127.1 + 311.7 ) * 43758.5453;
  return s - Math.floor( s );
}

/** Builds the figure's geometry in figure units: origin on the ground under the body, y up is negative. */
function anatomy( ph ) {
  const b = ph.body;
  const len = b.length;
  const H = b.height;
  const legL = ph.legs.length;
  const L = -len / 2;
  const R = len / 2;
  const yb = -legL;
  const yc = yb - H / 2;
  const Hr = H * ( 1 - 0.4 * b.taper - 0.15 * b.shoulder );
  const Hf = H * ( 1 + 0.12 * b.shoulder );
  const half = ( t ) => ( Hr + ( Hf - Hr ) * smoothstep( t ) ) / 2;
  // lungs deepen the chest downward; what the ground cuts off (short legs) goes up into the back
  const keel = ( t ) => b.chest * H * 0.85 * gauss( t, 0.76, 0.14 );
  const bellyRaw = ( t ) => yc + half( t ) + b.sag * H * 0.22 * gauss( t, 0.5, 0.25 ) - b.tuck * H * 0.28 * gauss( t, 0.28, 0.2 ) + keel( t );
  const grounded = ( t ) => clamp( bellyRaw( t ) + 0.6, 0, Math.max( 0, keel( t ) ) );
  const top = ( t ) => yc - half( t ) - b.hump * H * 0.35 * gauss( t, 0.45, 0.18 ) - b.shoulder * H * 0.08 * gauss( t, 0.78, 0.12 )
    - Math.max( 0, b.chest ) * H * 0.12 * gauss( t, 0.76, 0.14 ) - grounded( t ) * 0.6;
  const belly = ( t ) => Math.min( -0.6, bellyRaw( t ) );
  const X = ( t ) => L + t * len;

  const body = [
    [ L, yc - Hr * 0.05 ],
    [ X( 0.07 ), top( 0.07 ) + Hr * 0.06 ],
    [ X( 0.25 ), top( 0.25 ) ],
    [ X( 0.45 ), top( 0.45 ) ],
    [ X( 0.65 ), top( 0.65 ) ],
    [ X( 0.85 ), top( 0.85 ) ],
    [ R, yc - Hf * 0.2 ],
    [ R - 0.2, yc + Hf * 0.25 ],
    [ X( 0.82 ), belly( 0.82 ) ],
    [ X( 0.55 ), belly( 0.55 ) ],
    [ X( 0.28 ), belly( 0.28 ) ],
    [ X( 0.06 ), yc + Hr * 0.3 ],
  ];

  const h = ph.head;
  const hs = h.size;
  const swimmer = ph.legs.foot === "flipper";
  const hx = R + hs * 0.35 + ph.neck.length * 0.45;
  const hy = ( swimmer ? yc - Hf * 0.1 : yc - Hf * 0.5 - ph.neck.length * 0.8 + hs * 0.15 + ph.neck.drop * Hf ) - ph.neck.lift;
  return { len, H, legL, L, R, yb, yc, Hr, Hf, top, belly, X, body, hs, hx, hy };
}

function legShape( lx, yTop, w, legL, foot, isHind ) {
  if ( foot === "flipper" ) {
    return [
      [ lx - w * 0.5, yTop ], [ lx + w * 0.5, yTop ], [ lx + w * 0.35, -legL * 0.35 ],
      [ lx - 0.2, 0 ], [ lx - 2.6 - w, -0.25 ], [ lx - w * 0.6, -legL * 0.55 ],
    ];
  }
  const toe = foot === "hoof" ? 0.15 : foot === "hand" ? 1.1 : 0.55 + w * 0.25;
  if ( isHind ) {
    return [
      [ lx - w * 0.95, yTop ], [ lx + w * 0.85, yTop ], [ lx + w * 0.6, yTop * 0.6 ],
      [ lx + w * 0.25, yTop * 0.3 ], [ lx + w * 0.35, -0.6 ], [ lx + w * 0.4 + toe, -0.05 ],
      [ lx - w * 0.4, 0 ], [ lx - w * 0.45, yTop * 0.28 ], [ lx - w * 0.95, yTop * 0.62 ],
    ];
  }
  return [
    [ lx - w * 0.55, yTop ], [ lx + w * 0.6, yTop ], [ lx + w * 0.45, yTop * 0.45 ],
    [ lx + w * 0.35, -0.6 ], [ lx + w * 0.4 + toe, -0.05 ],
    [ lx - w * 0.45, 0 ], [ lx - w * 0.45, yTop * 0.5 ],
  ];
}

function tailShape( ph, a, anchor ) {
  const t = ph.tail;
  const tl = t.length;
  const th = t.thickness;
  const [ ax, ay ] = anchor;
  const parts = [];
  if ( t.kind === "fluke" ) {
    parts.push( taper( [ [ ax + 1, ay ], [ ax - tl * 0.35, ay + 0.2 ], [ ax - tl * 0.7, ay ] ], th * 1.8, th * 0.7 ) );
    const fx = ax - tl * 0.7;
    const spread = 2.4 + th;
    parts.push( [ [ fx + 0.4, ay - 0.5 ], [ fx - 2.6, ay - spread ], [ fx - 1.6, ay ], [ fx - 2.6, ay + spread * 0.9 ], [ fx + 0.4, ay + 0.5 ] ] );
  } else if ( t.kind === "curl" ) {
    parts.push( taper( [
      [ ax + 0.8, ay ], [ ax - tl * 0.3, ay - 0.6 ], [ ax - tl * 0.6, ay - tl * 0.35 ],
      [ ax - tl * 0.55, ay - tl * 0.75 ], [ ax - tl * 0.3, ay - tl * 0.85 ], [ ax - tl * 0.18, ay - tl * 0.65 ],
    ], th * 1.4, th * 0.5 ) );
  } else if ( t.kind === "club" ) {
    parts.push( taper( [ [ ax + 1, ay ], [ ax - tl * 0.5, ay - 0.3 ], [ ax - tl * 0.95, ay + 0.6 ], [ ax - tl * 1.1, ay + 0.8 ] ], th * 2.4, th * 1.2 ) );
  } else {
    if ( t.kind === "brush" ) {
      // a bushy tail: one plump teardrop, held out and slightly raised
      const w = 1.4 + th * 1.2;
      parts.push( [
        [ ax + 1, ay - w * 0.25 ], [ ax - tl * 0.35, ay - w * 0.55 ], [ ax - tl * 0.8, ay - w * 0.6 ],
        [ ax - tl * 1.1, ay + w * 0.1 ], [ ax - tl * 0.75, ay + w * 0.75 ], [ ax - tl * 0.3, ay + w * 0.6 ], [ ax + 1, ay + w * 0.35 ],
      ] );
    } else {
      // a thin tail hangs in a soft S
      parts.push( taper( [ [ ax + 1, ay ], [ ax - tl * 0.3, ay + tl * 0.08 ], [ ax - tl * 0.55, ay + tl * 0.4 ], [ ax - tl * 0.6, ay + tl * 0.75 ], [ ax - tl * 0.75, ay + tl * 0.95 ] ], th * 1.6, th * 0.4 ) );
    }
  }
  return parts;
}

function tailAnchor( a ) {
  return [ a.L + 0.6, a.yc - a.Hr * 0.15 ];
}

/** Ear outline and its size; thick coat rounds and shortens the ears. */
function earShape( ph, a ) {
  const earH = ph.head.ear;
  const earW = 0.9 + ph.head.earRound * 0.7;
  const ex0 = a.hx - a.hs * 0.25;
  const ey0 = a.hy - a.hs * 0.55;
  const pts = [ [ ex0 - earW, ey0 + 0.6 ], [ ex0 - earW * 0.7 - earH * 0.25, ey0 - earH * 0.7 ], [ ex0 - earH * 0.15, ey0 - earH ], [ ex0 + earW * 0.6, ey0 - earH * 0.4 ], [ ex0 + earW, ey0 + 0.6 ] ];
  return { pts, earH, earW, ex0, ey0 };
}

/** Skull and snout. */
function headShape( ph, a ) {
  const { hx, hy, hs } = a;
  const sn = ph.head.snout;
  return [
    [ hx - hs * 0.65, hy + hs * 0.45 ],
    [ hx - hs * 0.7, hy - hs * 0.25 ],
    [ hx - hs * 0.1, hy - hs * 0.72 ],
    [ hx + hs * 0.5, hy - hs * 0.55 ],
    [ hx + hs * 0.55 + sn, hy - hs * 0.08 ],
    [ hx + hs * 0.65 + sn, hy + hs * 0.22 ],
    [ hx + hs * 0.45 + sn * 0.85, hy + hs * 0.5 ],
    [ hx + hs * 0.05, hy + hs * 0.72 ],
  ];
}

/**
 * The figure's extent in figure units around its ground point: { minX, maxX, minY, maxY }.
 * Covers tail, back, ears, snout and whiskers, with a margin for outlines and fur.
 */
export function figureBounds( g ) {
  const ph = createPhenotype( g );
  const a = anatomy( ph );
  const pts = a.body.concat( headShape( ph, a ), earShape( ph, a ).pts, ...tailShape( ph, a, tailAnchor( a ) ) );
  const margin = 0.6 + ph.surface.fringe * 1.2 + ph.surface.plates * 2.4;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = 0;
  pts.forEach( ( [ px, py ] ) => {
    minX = Math.min( minX, px );
    maxX = Math.max( maxX, px );
    minY = Math.min( minY, py );
  } );
  if ( ph.surface.dorsalFin > 0 ) {
    minY = Math.min( minY, a.top( 0.5 ) - 1.5 - ph.surface.dorsalFin * 3 );
  }
  maxX += Math.min( 1, ph.head.whiskers * 10 ) + ph.head.whiskers * 2.6;
  return { minX: minX - margin, maxX: maxX + margin, minY: minY - margin, maxY: 1.6 };
}

/** Where the legs stand, and their outlines offset along x (the far pair steps forward). */
function legLayout( ph, a ) {
  const legW = ph.legs.width;
  const hindX = a.L + a.len * 0.2;
  const foreX = a.R - a.len * 0.2;
  const legTop = a.yc + a.H * 0.05;
  const legs = ( off ) => [
    legShape( hindX + off, legTop, legW, a.legL, ph.legs.foot, true ),
    legShape( foreX + off, legTop, legW * ph.legs.front, a.legL, ph.legs.foot, false ),
  ];
  return { legW, hindX, foreX, legTop, legs };
}

/** Every part of the main silhouette in figure units: tail, near legs, body, fringe, fin, neck, ear, head. */
function silhouetteParts( ph, a ) {
  const { R, yc, Hf, top, belly, X, hs, hx, hy } = a;
  const parts = [];
  tailShape( ph, a, tailAnchor( a ) ).forEach( ( p ) => parts.push( p ) );
  legLayout( ph, a ).legs( 0 ).forEach( ( p ) => parts.push( p ) );
  parts.push( a.body );

  const fur = ph.surface.fringe;
  if ( fur > 0 ) {
    const n = 6 + Math.round( fur * 24 );
    const tall = 0.2 + fur * 0.85;
    for ( let i = 0; i < n; i++ ) {
      const t0 = 0.04 + ( i / n ) * 0.86;
      const t1 = t0 + 1.3 * 0.86 / n;
      parts.push( [ [ X( t0 ), top( t0 ) + 0.5 ], [ X( t0 ) - 0.2, top( t0 ) - tall * 0.7 ], [ X( t0 ) - 0.6, top( t0 ) - tall ], [ X( t1 ), top( t1 ) + 0.3 ] ] );
      if ( t0 > 0.12 && t0 < 0.88 ) {
        parts.push( [ [ X( t0 ), belly( t0 ) - 0.5 ], [ X( t0 ) - 0.5, belly( t0 ) + tall * 0.7 ], [ X( t1 ), belly( t1 ) - 0.3 ] ] );
      }
    }
  }

  const fin = ph.surface.dorsalFin;
  if ( fin > 0 ) {
    const fh = 1.5 + fin * 3;
    parts.push( [ [ X( 0.38 ), top( 0.38 ) + 0.8 ], [ X( 0.46 ), top( 0.46 ) - fh * 0.6 ], [ X( 0.5 ) - 1, top( 0.5 ) - fh ], [ X( 0.6 ), top( 0.6 ) + 0.8 ] ] );
  }

  // neck joins head to shoulders
  parts.push( [ [ R - 2.5, yc - Hf * 0.35 ], [ hx - hs * 0.4, hy - hs * 0.45 ], [ hx + hs * 0.1, hy + hs * 0.5 ], [ R - 0.3, yc + Hf * 0.25 ] ] );

  // ears behind the head
  const ear = earShape( ph, a );
  if ( ear.earH > 0.6 ) {
    parts.push( ear.pts );
  }
  parts.push( headShape( ph, a ) );
  return parts;
}

/**
 * Draws the outer outline of a figure only, dashed, with no lines inside it: the founder's
 * shape laid over today's portrait. Needs a real canvas (it draws through an offscreen one).
 */
export function drawGhost( ctx, x, y, unit, g, opts ) {
  const o = opts || {};
  const ph = createPhenotype( g );
  const a = anatomy( ph );
  const parts = silhouetteParts( ph, a ).map( ( p ) => p.map( ( q ) => [ x + q[ 0 ] * unit, y + q[ 1 ] * unit ] ) );
  const off = document.createElement( "canvas" );
  off.width = ctx.canvas.width;
  off.height = ctx.canvas.height;
  const oc = off.getContext( "2d" );
  oc.setTransform( ctx.getTransform() );
  oc.lineJoin = "round";
  oc.lineCap = "round";
  // stroke every part twice as wide as the line, then cut every fill out: only the outer half stays
  oc.strokeStyle = o.color || "#1f5f86";
  oc.lineWidth = Math.max( 1.2, unit * 0.32 ) * 2;
  oc.setLineDash( [ unit * 0.9, unit * 0.6 ] );
  parts.forEach( ( p ) => {
    smooth( oc, p );
    oc.stroke();
  } );
  oc.globalCompositeOperation = "destination-out";
  oc.setLineDash( [] );
  parts.forEach( ( p ) => {
    smooth( oc, p );
    oc.fill();
  } );
  ctx.save();
  ctx.setTransform( 1, 0, 0, 1, 0, 0 );
  ctx.globalAlpha = o.alpha ?? 0.85;
  ctx.drawImage( off, 0, 0 );
  ctx.restore();
}

/** Draws a phenotype. Same arguments as drawFigure, with the anatomy object in place of genes. */
export function drawPhenotype( ctx, x, y, unit, ph, color, opts ) {
  const o = opts || {};
  const base = mix( color || ph.color, "#d9c48f", Math.max( 0, ph.surface.dry - 0.2 ) * 0.45 );
  const a = anatomy( ph );
  const { R, yb, yc, H, top, belly, X, hs, hx, hy } = a;
  const P = ( px, py ) => [ x + px * unit, y + py * unit ];
  const PP = ( pts ) => pts.map( ( p ) => P( p[ 0 ], p[ 1 ] ) );
  const lw = Math.max( 0.6, unit * 0.3 );
  const ink = shade( base, 0.32 );

  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  // ground shadow
  ctx.fillStyle = "rgba(0,0,0,0.22)";
  ctx.beginPath();
  ctx.ellipse( x + unit, y, a.len * 0.6 * unit, 1.5 * unit, 0, 0, Math.PI * 2 );
  ctx.fill();

  // Countershading: light back, base flanks, pale belly, darker legs down to the feet.
  const yTopPx = y + ( top( 0.45 ) - 2 ) * unit;
  const grad = ( f ) => {
    const gr = ctx.createLinearGradient( 0, yTopPx, 0, y );
    const bellyAt = clamp( ( yb - ( top( 0.45 ) - 2 ) ) / ( -( top( 0.45 ) - 2 ) ), 0.05, 0.95 );
    gr.addColorStop( 0, shade( base, 1.18 * f ) );
    gr.addColorStop( bellyAt * 0.55, shade( base, 1.0 * f ) );
    gr.addColorStop( bellyAt, mix( base, "#f3e8d2", 0.3 * f ) );
    gr.addColorStop( 1, shade( base, 0.68 * f ) );
    return gr;
  };

  const { legW, hindX, foreX, legs } = legLayout( ph, a );

  // far legs, a step forward and in shadow
  silhouette( ctx, legs( 1.1 ).map( PP ), shade( base, 0.62 ), ink, lw );

  // the main silhouette
  const anchor = tailAnchor( a );
  const h = ph.head;
  const { earH, earW, ex0, ey0 } = earShape( ph, a );
  const sn = h.snout;
  silhouette( ctx, silhouetteParts( ph, a ).map( PP ), grad( 1 ), ink, lw );

  // camouflage, clipped to the torso
  const pat = ph.surface.pattern;
  const strength = ph.surface.patternStrength;
  if ( pat && strength > 0 ) {
    ctx.save();
    smooth( ctx, PP( a.body ) );
    ctx.clip();
    ctx.fillStyle = shade( base, 0.45 );
    ctx.globalAlpha = 0.12 + strength * 0.63;
    if ( pat === "stripes" ) {
      const n = 2 + Math.round( strength * 8 );
      for ( let i = 0; i < n; i++ ) {
        const t = 0.1 + ( i + 0.5 ) * ( 0.78 / n );
        const sx = X( t );
        const w = 0.35 + strength * 0.35;
        smooth( ctx, PP( [ [ sx - w, top( t ) - 1 ], [ sx + w, top( t ) - 1 ], [ sx + w * 0.4 - 0.5, yc - H * 0.05 ], [ sx - 0.9, yc + H * 0.2 ], [ sx - w - 0.4, yc - H * 0.1 ] ] ) );
        ctx.fill();
      }
    } else {
      const n = 3 + Math.round( strength * 22 );
      for ( let i = 0; i < n; i++ ) {
        const t = 0.08 + hash( i ) * 0.84;
        const v = hash( i + 50 ) * 0.75;
        const sy = top( t ) + ( belly( t ) - top( t ) ) * v;
        const r = ( 0.45 + hash( i + 99 ) * 0.5 ) * ( 1 - v * 0.4 );
        ctx.beginPath();
        ctx.ellipse( x + X( t ) * unit, y + sy * unit, r * 1.3 * unit, r * unit, 0, 0, Math.PI * 2 );
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // dry skin: pale flecks low on the flank, one per 4 points of water retention
  const flecks = Math.round( ph.surface.dry * 25 );
  if ( flecks > 0 ) {
    ctx.save();
    smooth( ctx, PP( a.body ) );
    ctx.clip();
    ctx.strokeStyle = mix( base, "#f6ecd0", 0.6 );
    ctx.lineWidth = Math.max( 0.5, unit * 0.18 );
    ctx.globalAlpha = 0.25 + ph.surface.dry * 0.45;
    for ( let i = 0; i < flecks; i++ ) {
      const t = 0.1 + hash( i + 200 ) * 0.78;
      const v = 0.45 + hash( i + 250 ) * 0.4;
      const fy = top( t ) + ( belly( t ) - top( t ) ) * v;
      smoothOpen( ctx, PP( [ [ X( t ) - 0.35, fy ], [ X( t ) + 0.35, fy - 0.15 ] ] ) );
      ctx.stroke();
    }
    ctx.restore();
  }

  // brood size: a row of teats along the belly
  const teats = ph.surface.teats;
  if ( teats > 0 ) {
    ctx.fillStyle = mix( base, "#e2968c", 0.55 );
    // a long row packs them smaller
    const r = Math.min( 0.22, ( a.len * 0.42 ) / teats * 0.35 );
    for ( let i = 0; i < teats; i++ ) {
      const t = 0.3 + ( teats > 1 ? i / ( teats - 1 ) : 0.5 ) * 0.42;
      ctx.beginPath();
      ctx.ellipse( x + X( t ) * unit, y + ( belly( t ) - 0.05 ) * unit, r * unit, r * 0.75 * unit, 0, 0, Math.PI * 2 );
      ctx.fill();
    }
  }

  // armour: bands across the torso, scutes along the back
  const plates = ph.surface.plates;
  if ( plates > 0 ) {
    const bone = mix( base, "#e2d6b8", 0.55 + plates * 0.3 );
    const n = 3 + Math.round( plates * 4 );
    // bands across the torso only once armour is real; below that a faint ridge of scutes
    const bands = clamp( ( plates - 0.25 ) / 0.3, 0, 1 );
    ctx.save();
    smooth( ctx, PP( a.body ) );
    ctx.clip();
    ctx.strokeStyle = ink;
    ctx.lineWidth = lw;
    ctx.globalAlpha = bands * ( 0.25 + plates * 0.4 );
    for ( let i = 1; i < n && bands > 0; i++ ) {
      const t = 0.12 + ( i / n ) * 0.72;
      smoothOpen( ctx, PP( [ [ X( t ) - 0.4, top( t ) - 1 ], [ X( t ) + 0.4, yc ], [ X( t ) - 0.2, belly( t ) * 0.5 + yc * 0.5 ] ] ) );
      ctx.stroke();
    }
    ctx.restore();
    const sh = plates * 2.6;
    ctx.globalAlpha = Math.min( 1, 0.3 + plates * 3 );
    for ( let i = 0; i < n; i++ ) {
      const t0 = 0.12 + ( i / n ) * 0.72;
      const t1 = t0 + 0.72 / n;
      const tm = ( t0 + t1 ) / 2;
      detail( ctx, PP( [ [ X( t0 ) - 0.2, top( t0 ) + 0.5 ], [ X( tm ), top( tm ) - sh ], [ X( t1 ) + 0.2, top( t1 ) + 0.5 ] ] ), i % 2 ? bone : shade( bone, 0.9 ), ink, lw );
    }
    ctx.globalAlpha = 1;
    if ( ph.tail.kind === "club" ) {
      const cx = anchor[ 0 ] - ph.tail.length * 1.1;
      const cy = anchor[ 1 ] + 0.8;
      const r = 1 + plates * 0.9;
      detail( ctx, PP( [ [ cx - r * 1.2, cy ], [ cx - r * 0.5, cy - r ], [ cx + r * 0.6, cy - r * 0.8 ], [ cx + r, cy ], [ cx + r * 0.5, cy + r * 0.9 ], [ cx - r * 0.6, cy + r * 0.8 ] ] ), bone, ink, lw );
    }
  }

  // feet: hoof caps and claws
  [ [ foreX, ph.legs.front, 1 ], [ hindX, 1, 0.55 ] ].forEach( ( [ lx, wk, k ] ) => {
    const w = legW * wk;
    if ( ph.legs.foot === "hoof" ) {
      detail( ctx, PP( [ [ lx - w * 0.45, -0.9 ], [ lx + w * 0.45, -0.9 ], [ lx + w * 0.55 + 0.15, 0 ], [ lx - w * 0.45, 0 ] ] ), shade( base, 0.3 ), ink, lw * 0.6 );
    }
    const web = ph.legs.web;
    if ( ph.legs.foot !== "flipper" && ph.legs.foot !== "hoof" && web > 0 ) {
      // webbing: a pale membrane spreading forward from the toes
      const wl = 0.4 + web * 2.6;
      const wx = lx + w * 0.4;
      ctx.globalAlpha = 0.35 + web * 0.4;
      detail( ctx, PP( [ [ wx - 0.3, -0.75 ], [ wx + wl * 0.7, -0.5 - web * 0.4 ], [ wx + wl, -0.02 ], [ wx - 0.2, -0.02 ] ] ), mix( base, "#e8d9c4", 0.4 ), ink, lw * 0.4 );
      ctx.globalAlpha = 1;
    }
    // a flipper keeps only the nails that digging grows
    const flip = ph.legs.foot === "flipper";
    const c = flip ? 0 : ph.legs.claws * k;
    const dug = ph.legs.digClaw * k * k;
    if ( flip ? dug > 0.3 : c > 0.06 ) {
      const cl = 0.4 + c * 1.5 + dug;
      const tx = lx + w * 0.4 + ( ph.legs.foot === "hand" ? 1.1 : 0.55 + w * 0.25 );
      for ( let j = 0; j < 3; j++ ) {
        const cx = tx - j * 0.45;
        detail( ctx, PP( [ [ cx - 0.5, -0.5 ], [ cx + cl * 0.6, -0.45 ], [ cx + cl, 0 ], [ cx - 0.2, -0.05 ] ] ), "#efe6d2", ink, lw * 0.6 );
      }
    }
  } );

  // inner ear
  if ( earH > 1.2 ) {
    ctx.fillStyle = "rgba(226,150,140,0.6)";
    smooth( ctx, PP( [ [ ex0 - earW * 0.5, ey0 + 0.2 ], [ ex0 - earH * 0.15, ey0 - earH * 0.75 ], [ ex0 + earW * 0.4, ey0 + 0.2 ] ] ) );
    ctx.fill();
  }

  // face
  const er = h.eye;
  const ex = hx + hs * 0.3;
  const ey = hy - hs * 0.15;
  const [ epx, epy ] = P( ex, ey );
  ctx.fillStyle = "#f6f1e4";
  ctx.beginPath();
  ctx.ellipse( epx, epy, er * 1.3 * unit, er * 1.15 * unit, 0, 0, Math.PI * 2 );
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = lw * 0.7;
  ctx.stroke();
  ctx.fillStyle = "#1b1b1b";
  ctx.beginPath();
  ctx.arc( epx + er * 0.25 * unit, epy, Math.max( 0.6, er * 0.85 * unit ), 0, Math.PI * 2 );
  ctx.fill();
  if ( er * unit > 1.2 ) {
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc( epx, epy - er * 0.3 * unit, er * 0.3 * unit, 0, Math.PI * 2 );
    ctx.fill();
  }
  if ( h.brow > 0.2 ) {
    ctx.strokeStyle = ink;
    ctx.lineWidth = lw * ( 1 + h.brow );
    smoothOpen( ctx, PP( [ [ ex - er * 1.4, ey - er * 1.6 ], [ ex, ey - er * 1.2 ], [ ex + er * 1.5, ey - er * 0.6 ] ] ) );
    ctx.stroke();
  }

  // nostril and mouth
  const nx = hx + hs * 0.55 + sn;
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc( x + nx * unit, y + ( hy + hs * 0.05 ) * unit, Math.max( 0.5, 0.22 * unit ), 0, Math.PI * 2 );
  ctx.fill();
  const mouthY = hy + hs * 0.38;
  ctx.strokeStyle = ink;
  ctx.lineWidth = lw * 0.8;
  smoothOpen( ctx, PP( [ [ nx + 0.1, mouthY - 0.1 ], [ hx + hs * 0.5 + sn * 0.5, mouthY + 0.1 ], [ hx + hs * 0.25, mouthY - 0.15 * hs ] ] ) );
  ctx.stroke();
  if ( h.fangs > 0 ) {
    const fl = 0.3 + h.fangs * 1.6;
    [ nx - 0.9, nx - 2.2 ].forEach( ( fx, i ) => {
      const k = i ? 0.7 : 1;
      detail( ctx, PP( [ [ fx - 0.3 * k, mouthY ], [ fx + 0.3 * k, mouthY ], [ fx, mouthY + fl * k ] ] ), "#f7f2e6", ink, lw * 0.5 );
    } );
  }

  if ( h.whiskers > 0 ) {
    ctx.strokeStyle = `rgba(250,244,230,${ 0.4 + h.whiskers * 0.4 })`;
    ctx.lineWidth = Math.max( 0.4, unit * 0.12 );
    for ( let i = 0; i < 3; i++ ) {
      const sy = hy + hs * ( 0.15 + i * 0.12 );
      smoothOpen( ctx, PP( [ [ nx - 0.8, sy ], [ nx + 1 + h.whiskers, sy - 0.3 + i * 0.4 ], [ nx + 1 + h.whiskers * 2.6, sy + ( i - 1 ) * 0.9 ] ] ) );
      ctx.stroke();
    }
  }

  // a soft highlight along the back reads as light from above
  ctx.strokeStyle = "rgba(255,248,230,0.14)";
  ctx.lineWidth = Math.max( 0.6, unit * 0.5 );
  smoothOpen( ctx, PP( [ [ X( 0.15 ), top( 0.15 ) + 0.9 ], [ X( 0.45 ), top( 0.45 ) + 0.9 ], [ X( 0.75 ), top( 0.75 ) + 0.9 ] ] ) );
  ctx.stroke();

  if ( o.detail === "high" ) {
    drawDetail( ctx, ph, a, legLayout( ph, a ), PP, unit, base, ink, lw );
  }

  ctx.restore();
}

/**
 * The high-detail layer of large portraits. Every gene it covers adds things you can count or
 * measure, a step every few gene points: hair (coat), muscle lines (metabolism), ribs (lungs),
 * scales (armour), belly folds (fat), teeth (diet), muzzle dots and iris (senses), toes and grip
 * pads (climbing), knee creases (limbs) and a ruler under the body (size). Board sprites skip it.
 */
function drawDetail( ctx, ph, a, lay, PP, unit, base, ink, lw ) {
  const d = ph.detail;
  const { L, R, len, yc, H, top, belly, X, hs, hx, hy } = a;
  const thin = Math.max( 0.5, unit * 0.11 );
  const line = ( pts, color, width, alpha ) => {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    smoothOpen( ctx, PP( pts ) );
    ctx.stroke();
  };
  const dot = ( px, py, r, color, alpha ) => {
    const [ cx, cy ] = PP( [ [ px, py ] ] )[ 0 ];
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse( cx, cy, r * unit, r * unit, 0, 0, Math.PI * 2 );
    ctx.fill();
  };
  const clipBody = () => {
    ctx.save();
    smooth( ctx, PP( a.body ) );
    ctx.clip();
  };
  const hairInk = shade( base, 0.55 );

  // size: a ruler under the body, one tick per figure unit of body length, a long one every 5
  const ry = 0.9;
  line( [ [ L, ry ], [ R, ry ] ], "#f3ead6", thin, 0.6 );
  for ( let u = 0; u <= len; u++ ) {
    line( [ [ L + u, ry ], [ L + u, ry + ( u % 5 === 0 ? 0.6 : 0.3 ) ] ], "#f3ead6", thin, 0.6 );
  }

  // coat: hair tufts break the back line and hang from the belly, short strokes on the flank
  const hairN = Math.round( 6 + d.coat * 40 );
  const hairL = 0.3 + d.coat * 1.6;
  for ( let i = 0; i < hairN; i++ ) {
    const t = 0.06 + ( ( i + 0.5 ) / hairN ) * 0.84;
    const j = hash( i + 300 ) - 0.5;
    const bx = X( t );
    const by = top( t ) + 0.25;
    // uneven lengths, so the back reads as a coat and not a comb
    const hl = hairL * ( 0.7 + hash( i + 350 ) * 0.5 );
    line( [ [ bx, by ], [ bx - hl * 0.35, by - hl * ( 0.55 + j * 0.3 ) ], [ bx - hl * 0.9, by - hl * ( 0.45 + j * 0.3 ) ] ], hairInk, thin, 0.55 );
    if ( i % 2 === 0 && t > 0.15 && t < 0.85 ) {
      const fy = belly( t ) - 0.2;
      line( [ [ bx, fy ], [ bx - hairL * 0.15, fy + hairL * 0.35 ], [ bx - hairL * 0.35, fy + hairL * 0.6 ] ], hairInk, thin, 0.6 );
    }
  }
  clipBody();
  const flankN = Math.round( d.coat * 30 );
  for ( let i = 0; i < flankN; i++ ) {
    const t = 0.1 + hash( i + 400 ) * 0.78;
    const fy = top( t ) + ( belly( t ) - top( t ) ) * ( 0.15 + hash( i + 450 ) * 0.6 );
    line( [ [ X( t ), fy ], [ X( t ) - hairL * 0.3, fy + hairL * 0.12 ], [ X( t ) - hairL * 0.5, fy + hairL * 0.3 ] ], hairInk, thin, 0.35 );
  }

  // metabolism: nested muscle lines on shoulder and thigh, more and darker when it runs fast
  const muscles = 1 + Math.round( d.metab * 6 );
  for ( let k = 0; k < muscles; k++ ) {
    const off = k * 0.45;
    const alpha = 0.1 + d.metab * 0.25;
    line( [ [ lay.foreX - 1.6 - off, yc - H * 0.32 ], [ lay.foreX + 0.4 - off * 0.3, yc - H * 0.02 ], [ lay.foreX - 0.2 - off * 0.5, yc + H * 0.4 ] ], ink, thin, alpha );
    line( [ [ lay.hindX + 1.8 + off, yc - H * 0.3 ], [ lay.hindX - 0.2 + off * 0.3, yc ], [ lay.hindX + 0.4 + off * 0.5, yc + H * 0.4 ] ], ink, thin, alpha );
  }

  // lungs: one rib per 10 points across the chest
  const ribs = Math.round( d.lungs * 10 );
  for ( let i = 0; i < ribs; i++ ) {
    const t = 0.45 + ( ribs > 1 ? i / ( ribs - 1 ) : 0.5 ) * 0.2;
    line( [ [ X( t ) + 0.3, top( t ) + H * 0.25 ], [ X( t ) - 0.2, yc + H * 0.1 ], [ X( t ) + 0.2, belly( t ) - H * 0.12 ] ], ink, thin, 0.14 );
  }

  // armour: small scales over the upper flank, one per 1.7 points
  const scales = Math.round( d.armour * 60 );
  for ( let i = 0; i < scales; i++ ) {
    const t = 0.1 + hash( i + 500 ) * 0.78;
    const sy = top( t ) + ( belly( t ) - top( t ) ) * ( 0.1 + hash( i + 550 ) * 0.5 );
    const sx = X( t );
    line( [ [ sx - 0.35, sy ], [ sx, sy + 0.25 ], [ sx + 0.35, sy ] ], ink, thin, 0.32 );
  }

  // fat: folds low on the belly
  const folds = Math.round( d.fat * 12 );
  for ( let i = 0; i < folds; i++ ) {
    const t = 0.35 + ( folds > 1 ? i / ( folds - 1 ) : 0.5 ) * 0.35;
    line( [ [ X( t ) - 0.6, belly( t ) - 0.5 ], [ X( t ), belly( t ) - 0.25 ], [ X( t ) + 0.6, belly( t ) - 0.5 ] ], ink, thin, 0.25 );
  }
  ctx.restore();

  // limbs: a knee crease on each near leg, longer on longer legs
  const crease = 0.3 + d.limbs * 1.4;
  const cy = lay.legTop * 0.45;
  [ [ lay.hindX, lay.legW ], [ lay.foreX, lay.legW * ph.legs.front ] ].forEach( ( [ lx, w ] ) => {
    line( [ [ lx - w * 0.35, cy ], [ lx - w * 0.35 + crease * 0.5, cy + 0.12 ], [ lx - w * 0.35 + crease, cy + 0.05 ] ], ink, thin, 0.45 );
  } );

  // climbing: separate toes and grip pads, both growing with the gene
  const foot = ph.legs.foot;
  if ( foot !== "flipper" && foot !== "hoof" ) {
    const toeL = 0.2 + d.climb * 1.4;
    const pad = 0.1 + d.climb * 0.35;
    [ [ lay.foreX, lay.legW * ph.legs.front ], [ lay.hindX, lay.legW ] ].forEach( ( [ lx, w ] ) => {
      const tx = lx + w * 0.4 + ( foot === "hand" ? 1.1 : 0.55 + w * 0.25 );
      for ( let j = 0; j < 3; j++ ) {
        const px = tx - j * 0.45 - 0.15;
        line( [ [ px, -0.05 ], [ px - 0.05, -0.05 - toeL ] ], ink, thin, 0.5 );
        dot( px - 0.2, 0.02, pad, shade( base, 0.35 ), 0.8 );
      }
    } );
  }

  // senses: whisker pads on the muzzle, and an iris whose pupil narrows as senses sharpen
  const h = ph.head;
  const nx = hx + hs * 0.55 + h.snout;
  const pads = Math.round( d.senses * 14 );
  for ( let i = 0; i < pads; i++ ) {
    dot( nx - 0.5 - Math.floor( i / 3 ) * 0.42, hy + hs * ( 0.06 + ( i % 3 ) * 0.11 ), 0.09, ink, 0.6 );
  }
  const er = h.eye;
  const ex = hx + hs * 0.3 + er * 0.25;
  const ey = hy - hs * 0.15;
  dot( ex, ey, er * 0.85, mix( "#6b4a22", "#d9a441", d.senses ), 1 );
  dot( ex, ey, er * ( 0.72 - d.senses * 0.38 ), "#141414", 1 );
  dot( ex - er * 0.25, ey - er * 0.3, er * 0.22, "#ffffff", 0.9 );

  // diet: a row of teeth along the mouth, one per 7 points
  const teeth = Math.round( d.diet * 14 );
  const mouthY = hy + hs * 0.38;
  const m0 = nx - 0.2;
  const m1 = hx + hs * 0.45;
  const ts = 0.15 + d.diet * 0.25;
  ctx.globalAlpha = 1;
  for ( let i = 0; i < teeth; i++ ) {
    const tx = m0 - ( teeth > 1 ? i / ( teeth - 1 ) : 0 ) * Math.max( 0, m0 - m1 );
    detail( ctx, PP( [ [ tx - ts * 0.5, mouthY - 0.05 ], [ tx + ts * 0.5, mouthY - 0.05 ], [ tx, mouthY + ts ] ] ), "#f7f2e6", ink, lw * 0.3 );
  }
  ctx.globalAlpha = 1;
}

// Sprites: a figure drawn once per species, genes and size, then copied onto the board.
const spriteCache = new Map();
const SPRITE_W = 65;
const SPRITE_H = 46;
const SPRITE_X = 31;
const SPRITE_Y = 42;

function spriteKey( g, color, unit ) {
  // every gene shows in the figure, so every gene is in the key
  return color + "|" + Math.round( unit * 8 ) + "|" + [
    g.size, g.limbs, g.swim, g.climb, g.dig, g.coat, g.fat, g.armour, g.camo, g.senses, g.diet, g.metab, g.waterRet, g.lungs, g.brood,
  ].map( ( v ) => Math.round( v / 3 ) ).join( "," );
}

function sprite( g, color, unit ) {
  const key = spriteKey( g, color, unit );
  let c = spriteCache.get( key );
  if ( !c ) {
    if ( spriteCache.size > 600 ) {
      spriteCache.clear();
    }
    const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
    c = document.createElement( "canvas" );
    c.width = Math.ceil( SPRITE_W * unit * dpr );
    c.height = Math.ceil( SPRITE_H * unit * dpr );
    const ctx = c.getContext( "2d" );
    ctx.setTransform( dpr, 0, 0, dpr, 0, 0 );
    drawFigure( ctx, SPRITE_X * unit, SPRITE_Y * unit, unit, g, color );
    spriteCache.set( key, c );
  }
  return c;
}

/** Draws a figure through the sprite cache. Same result as drawFigure, much faster on a full board. */
export function drawFigureCached( ctx, x, y, unit, g, color ) {
  const c = sprite( g, color, unit );
  ctx.drawImage( c, x - SPRITE_X * unit, y - SPRITE_Y * unit, SPRITE_W * unit, SPRITE_H * unit );
}

/** A board piece: base disc with a ring, figure on top, sized by local population. */
export function drawPiece( ctx, x, y, s, piece ) {
  const k = 0.8 + piece.pop * 0.5;
  const rx = s * 0.34 * k;
  const ry = rx * SQUASH;
  ctx.fillStyle = "rgba(0,0,0,0.25)";
  ctx.beginPath();
  ctx.ellipse( x, y + ry * 0.35, rx * 1.05, ry * 1.05, 0, 0, Math.PI * 2 );
  ctx.fill();
  ctx.fillStyle = piece.isYours ? "#f2b134" : piece.isRival ? "#86b6dc" : "#d9d4c7";
  ctx.beginPath();
  ctx.ellipse( x, y, rx, ry, 0, 0, Math.PI * 2 );
  ctx.fill();
  ctx.fillStyle = piece.isYours ? "#7a5410" : piece.isRival ? "#2f4a63" : "#6c6a63";
  ctx.beginPath();
  ctx.ellipse( x, y, rx * 0.72, ry * 0.72, 0, 0, Math.PI * 2 );
  ctx.fill();
  drawFigureCached( ctx, x - s * 0.05, y, ( s * 0.042 ) * k, piece.genes, piece.color );
}

/** Renders a figure into a small canvas, centred, on a plinth. */
export function figureCanvas( canvas, genes, color, opts ) {
  const o = opts || {};
  const w = canvas.clientWidth || canvas.width;
  const h = canvas.clientHeight || canvas.height;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext( "2d" );
  ctx.setTransform( dpr, 0, 0, dpr, 0, 0 );
  ctx.clearRect( 0, 0, w, h );
  if ( o.plinth !== false ) {
    const px = w / 2;
    const py = h * 0.8;
    const rx = w * 0.36;
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.beginPath();
    ctx.ellipse( px, py + 4, rx, rx * 0.28, 0, 0, Math.PI * 2 );
    ctx.fill();
    ctx.fillStyle = o.ring || "#f2b134";
    ctx.beginPath();
    ctx.ellipse( px, py, rx, rx * 0.28, 0, 0, Math.PI * 2 );
    ctx.fill();
    ctx.fillStyle = o.ringInner || "#3a3f3c";
    ctx.beginPath();
    ctx.ellipse( px, py, rx * 0.82, rx * 0.22, 0, 0, Math.PI * 2 );
    ctx.fill();
  }
  // The old fixed scale keeps size differences visible; tall or long figures shrink to fit.
  // With a figure to compare against, both fit and centre on the pair, so they line up.
  const own = figureBounds( genes );
  const other = o.compare ? figureBounds( o.compare ) : own;
  const minX = Math.min( own.minX, other.minX );
  const maxX = Math.max( own.maxX, other.maxX );
  const minY = Math.min( own.minY, other.minY );
  const groundY = h * 0.8;
  const fit = Math.min( ( w * 0.94 ) / ( maxX - minX ), ( groundY - h * 0.03 ) / -minY );
  const unit = Math.min( Math.min( w / 40, h / 30 ) * ( o.zoom || 1 ), fit );
  const gx = w / 2 - ( ( minX + maxX ) / 2 ) * unit;
  // the detail layer only where it can be seen: list rows and insets stay plain
  const high = o.detail !== "low" && unit >= DETAIL_UNIT;
  drawFigure( ctx, gx, groundY, unit, genes, color, { detail: high ? "high" : "low" } );
  if ( o.ghost && o.compare && high ) {
    const ghostColor = "#1f5f86";
    drawGhost( ctx, gx, groundY, unit, o.compare, { color: ghostColor } );
    // legend: a dashed stroke and whose outline it is
    ctx.save();
    ctx.strokeStyle = ghostColor;
    ctx.lineWidth = 2;
    ctx.setLineDash( [ 5, 3 ] );
    ctx.beginPath();
    ctx.moveTo( 8, h - 10 );
    ctx.lineTo( 28, h - 10 );
    ctx.stroke();
    ctx.fillStyle = ghostColor;
    ctx.font = "11px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    ctx.fillText( ( o.ghostLabel || "founder" ) + " outline", 33, h - 10 );
    ctx.restore();
  }
}

/** Pixels per figure unit from which figureCanvas draws the detail layer. */
const DETAIL_UNIT = 5;
