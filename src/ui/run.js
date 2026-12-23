/**
 * Run screen: the board after each run, the species list, the tree of life,
 * the run report, species cards, history and the end screen.
 * The simulation lives in a Web Worker; this module only draws its views.
 */
import { $, $$, esc, fmt, signed } from "./dom.js";
import { SimClient } from "./sim-client.js";
import { drawBoard, pickTile } from "../board/board.js";
import { figureCanvas } from "../board/figure.js";
import { portraitSlot } from "./portrait.js";
import { makePlanet, BIOME_LABELS, toCelsius } from "../sim/planet.js";
import { GENE_GROUPS, GENE_KEYS, GENE_LABELS, CHROMOSOMES } from "../sim/genome.js";
import { CAUSE_COLORS, TILE_CAPACITY } from "../sim/ecology.js";
import { saveGame, MODEL_LABEL } from "../ai/rival-client.js";
import { displayName as nm, aiName, nameSpeciesOf, resetNames, onNamed } from "../ai/naming-client.js";
import { habitatOf } from "../ai/naming.js";

const state = {
  client: null,
  settings: null,
  planet: null,
  view: null,
  report: null,
  history: [],
  index: 0,
  layer: "species",
  ov: { arrows: true, ghost: true, event: false },
  zoom: 1,
  runN: 50,
  treeScale: "all",
  range: null,
  busy: false,
  endShown: false,
  winShown: false,
  cardSp: null,
  occupants: null,
  gameId: null,
};

let boardInfo = null;
let hooks = null;

const AMBER = "#f2b134";
const BLUE = "#86b6dc";
/** Plinth rings for figures: yours amber (the default), the rival's blue, the rest grey. */
const RIVAL_RING = { ring: BLUE, ringInner: "#2f4a63" };
const OTHER_RING = { ring: "#d9d4c7", ringInner: "#5b5a55" };

function ringOf( sp ) {
  return sp.isPlayer ? {} : sp.isRival ? RIVAL_RING : OTHER_RING;
}

function speciesById( id ) {
  return state.view.species[ id ];
}

/** Copies a view's tile fields onto the static planet the board draws. */
function mergeTiles( view ) {
  view.tiles.forEach( ( v, i ) => Object.assign( state.planet.tiles[ i ], v ) );
}

/**
 * Tile occupants per tile. A species that migrated this run is shown only on the
 * tiles it reached, not on the ones it came from.
 */
function occupants( view, report ) {
  const moved = report && report.overlays.moved;
  if ( !moved ) {
    return view.pieces;
  }
  const reached = Object.fromEntries( Object.entries( moved ).map( ( [ id, tiles ] ) => [ id, new Set( tiles ) ] ) );
  return view.pieces.map( ( ps, i ) => ps.filter( ( [ id ] ) => !reached[ id ] || reached[ id ].has( i ) ) );
}

function piecesOf( view, report ) {
  return occupants( view, report ).map( ( ps ) => ps.slice( 0, 3 ).map( ( [ id, n ] ) => {
    const sp = view.species[ id ];
    return { genes: sp.genes, color: sp.color, isYours: sp.isPlayer, isRival: sp.isRival, pop: Math.min( 1, n / TILE_CAPACITY ), id, n };
  } ) );
}

// ---------- board ----------

function drawRunBoard() {
  const wrap = $( "#runBoardWrap" );
  const width = Math.max( 300, Math.min( wrap.clientWidth - 36, ( wrap.clientHeight - 20 ) * 1.75 ) * state.zoom );
  wrap.classList.toggle( "zoomed", state.zoom > 1 );
  const r = state.report;
  const ov = r ? r.overlays : null;
  let ghost = ov && state.ov.ghost ? new Set( ov.prevRange ) : null;
  if ( state.range !== null ) {
    ghost = new Set();
    state.occupants.forEach( ( ps, i ) => {
      if ( ps.some( ( [ id ] ) => id === state.range ) ) {
        ghost.add( i );
      }
    } );
  }
  boardInfo = drawBoard( $( "#runBoard" ), state.planet.tiles, {
    width,
    layer: state.layer,
    pieces: state.pieces,
    ghost,
    event: ov && state.ov.event ? new Set( ov.eventTiles ) : null,
    arrows: ov && state.ov.arrows ? ov.arrows.map( ( a ) => ( { from: a.from, to: a.to, color: a.isPlayer ? AMBER : a.isRival ? BLUE : "#d9695b" } ) ) : null,
  } );
}

function wireBoard() {
  const canvas = $( "#runBoard" );
  const tip = $( "#runTip" );
  const pick = ( e ) => {
    const r = canvas.getBoundingClientRect();
    return pickTile( state.planet.tiles, boardInfo, e.clientX - r.left, e.clientY - r.top );
  };
  canvas.addEventListener( "mousemove", ( e ) => {
    const i = pick( e );
    if ( i < 0 || !state.view ) {
      tip.style.display = "none";
      return;
    }
    const t = state.planet.tiles[ i ];
    let html = `<b>${ BIOME_LABELS[ t.biome ] }</b>${ t.island ? " · island" : "" } <span class="faint">${ t.c },${ t.r }</span>` +
      `<br><span class="muted">${ Math.round( toCelsius( t.temp ) ) } °C · moisture ${ Math.round( t.moist * 100 ) } · food ${ Math.round( t.vegCap * 100 ) }</span>`;
    for ( const [ id, n ] of state.occupants[ i ] ) {
      const sp = speciesById( id );
      html += `<br><span style="color:${ sp.isPlayer ? AMBER : sp.isRival ? BLUE : "#d9d4c7" }">${ sp.isPlayer ? "◉" : sp.isRival ? "◆" : "○" } ${ esc( nm( sp.name ) ) }</span> <span class="muted">${ n } here${ sp.isRival ? " · AI rival" : "" }</span>`;
    }
    const ov = state.report && state.report.overlays;
    if ( ov && ov.prevRange.includes( i ) && !state.occupants[ i ].some( ( [ id ] ) => speciesById( id ).isPlayer ) ) {
      html += `<br><span class="muted">◌ your lineage lived here before this run</span>`;
    }
    tip.innerHTML = html;
    const stage = canvas.closest( ".stage" ).getBoundingClientRect();
    tip.style.left = ( e.clientX - stage.left + 14 ) + "px";
    tip.style.top = ( e.clientY - stage.top + 14 ) + "px";
    tip.style.display = "block";
  } );
  canvas.addEventListener( "mouseleave", () => {
    tip.style.display = "none";
  } );
  canvas.addEventListener( "click", ( e ) => {
    const i = pick( e );
    const ps = i >= 0 && state.view.pieces[ i ];
    if ( ps && ps.length ) {
      openCard( ps[ 0 ][ 0 ] );
    }
  } );
}

// ---------- header ----------

function renderHeader() {
  const v = state.view;
  $( "#genVal" ).textContent = fmt( v.gen );
  $( "#yearVal" ).textContent = fmt( v.gen / 10 );
  $( "#phaseVal" ).textContent = ( v.climate.ice > 0.5 ? "❄ " : "" ) + v.climate.short;
  const lin = v.lineage;
  $( "#linPill" ).textContent = lin.extinct
    ? `✝ Your lineage · died out at gen ${ fmt( lin.extinctGen ) }`
    : `◉ Your lineage · ${ lin.alive } species · ${ fmt( lin.pop ) }`;
  const rv = v.rival;
  $( "#rivalPill" ).hidden = !rv;
  $( "#rivalLegend" ).hidden = !rv;
  $( "#rivalTreeKey" ).hidden = !rv;
  if ( rv ) {
    $( "#rivalPill" ).textContent = rv.extinct
      ? `✝ AI rival · died out at gen ${ fmt( rv.extinctGen ) }`
      : `◆ AI rival · ${ rv.alive } species · ${ fmt( rv.pop ) }`;
  }
  const ex = v.experiment;
  $( "#expStatus" ).innerHTML = ex.id === "none" ? "" : `Experiment: ${ esc( ex.label ) } <b>${ esc( ex.metric ) }</b>`;
  $( "#expStatus" ).title = ex.id === "none" ? "" : `${ ex.label } ${ ex.metric }`;
}

function renderHistory() {
  const h = $( "#hist" );
  h.max = state.history.length - 1;
  h.value = state.index;
  $( "#histVal" ).textContent = "gen " + fmt( state.history[ state.index ].gen );
  const latest = state.index === state.history.length - 1;
  const canBranch = state.history[ state.index ].canBranch;
  $( "#viewNote" ).textContent = latest ? "" : canBranch
    ? `Viewing gen ${ fmt( state.history[ state.index ].gen ) }. Running from here drops the later runs.`
    : `Viewing gen ${ fmt( state.history[ state.index ].gen ) }. Too old to branch from.`;
  $( "#runBtn" ).disabled = state.busy || !canBranch;
  $( "#openReport" ).disabled = !state.report;
}

// ---------- species list ----------

function deltaCell( sp ) {
  if ( sp.extinctGen !== null ) {
    return `<div class="delta flat"></div>`;
  }
  if ( sp.arrives ) {
    return `<div class="delta flat">arrives gen ${ fmt( sp.arrives ) }</div>`;
  }
  const d = sp.prevPop ? Math.round( ( sp.pop - sp.prevPop ) / sp.prevPop * 100 ) : sp.pop ? 100 : 0;
  const cls = d > 1 ? "up" : d < -1 ? "down" : "flat";
  const arrow = d > 1 ? "▲" : d < -1 ? "▼" : "─";
  return `<div class="delta ${ cls }">${ signed( d, "%" ) } ${ arrow }</div>`;
}

function renderList() {
  const host = $( "#list" );
  const v = state.view;
  host.innerHTML = `<div class="list-head"><span class="title">Species</span><span class="label">Population</span><span class="label">This run</span></div>`;
  const alive = v.species.filter( ( s ) => s.extinctGen === null );
  const groups = [
    [ "Your lineage", alive.filter( ( s ) => s.isPlayer ).sort( ( a, b ) => b.pop - a.pop ) ],
    [ "AI rival", alive.filter( ( s ) => s.isRival ).sort( ( a, b ) => b.pop - a.pop ) ],
    [ "Others", alive.filter( ( s ) => !s.isPlayer && !s.isRival ).sort( ( a, b ) => b.pop - a.pop ) ],
    [ "Extinct", v.species.filter( ( s ) => s.extinctGen !== null ).sort( ( a, b ) => b.extinctGen - a.extinctGen ) ],
  ];
  for ( const [ label, list ] of groups ) {
    if ( !list.length ) {
      continue;
    }
    const h = document.createElement( "div" );
    h.className = "sp-group";
    h.textContent = label;
    host.appendChild( h );
    for ( const sp of list ) {
      const row = document.createElement( "div" );
      const dead = sp.extinctGen !== null;
      row.className = "sp" + ( sp.isPlayer ? " yours" : sp.isRival ? " rival" : "" ) + ( dead ? " dead" : "" );
      row.tabIndex = 0;
      const sub = dead ? `extinct gen ${ fmt( sp.extinctGen ) }${ sp.extinctCause ? ", " + sp.extinctCause : "" }` : sp.role;
      row.innerHTML =
        `<canvas class="thumb"></canvas>` +
        `<div class="name">${ dead ? "✝ " : sp.isPlayer ? "◉ " : sp.isRival ? "◆ " : "" }${ esc( nm( sp.name ) ) }<small>${ esc( sub ) }</small></div>` +
        `<div class="pop">${ dead ? "–" : fmt( sp.pop ) }</div>` +
        deltaCell( sp );
      row.addEventListener( "click", () => openCard( sp.id ) );
      row.addEventListener( "keydown", ( e ) => {
        if ( e.key === "Enter" || e.key === " " ) {
          e.preventDefault();
          openCard( sp.id );
        }
      } );
      host.appendChild( row );
      figureCanvas( row.querySelector( "canvas" ), sp.genes, sp.color, { ...ringOf( sp ), zoom: 0.95 } );
    }
  }
}

// ---------- tree of life ----------

/** Species in tree order: your lineage first, then the rival's, each species followed by its descendants. */
function treeOrder( species ) {
  const kids = new Map();
  species.forEach( ( s ) => {
    if ( s.parent !== null ) {
      if ( !kids.has( s.parent ) ) {
        kids.set( s.parent, [] );
      }
      kids.get( s.parent ).push( s );
    }
  } );
  const out = [];
  const visit = ( s ) => {
    out.push( s );
    ( kids.get( s.id ) || [] ).forEach( visit );
  };
  species.filter( ( s ) => s.parent === null ).sort( ( a, b ) => ( b.isPlayer - a.isPlayer ) || ( b.isRival - a.isRival ) || a.id - b.id ).forEach( visit );
  return out;
}

/** Draws the tree into an SVG. Band width shows population, branches leave the parent's lane. */
export function treeSvg( svg, view, scale ) {
  const W = svg.clientWidth || 800;
  const H = svg.clientHeight || 140;
  const end = Math.max( 10, view.gen );
  const start = scale === "recent" ? Math.max( 0, end - 300 ) : 0;
  const left = 74;
  const right = 150;
  const X = ( g ) => left + ( ( Math.max( g, start ) - start ) / ( end - start ) ) * ( W - left - right );
  const order = treeOrder( view.species );
  const lanes = order.length;
  const top = 8;
  const bottom = H - 20;
  const laneH = Math.min( 24, ( bottom - top ) / Math.max( 1, lanes ) );
  const laneY = new Map();
  order.forEach( ( s, i ) => laneY.set( s.id, top + laneH * ( i + 0.5 ) ) );
  const maxPop = Math.max( 1, ...view.species.flatMap( ( s ) => s.history.map( ( h ) => h[ 1 ] ) ) );
  const width = ( pop ) => pop <= 0 ? 0 : Math.max( 1.2, Math.sqrt( pop / maxPop ) * laneH * 0.95 );
  const ease = ( t ) => {
    t = Math.max( 0, Math.min( 1, t ) );
    return t * t * ( 3 - 2 * t );
  };
  let s = "";

  // this run
  if ( state.report && state.report.from >= start ) {
    s += `<rect x="${ X( state.report.from ) }" y="0" width="${ Math.max( 1, X( end ) - X( state.report.from ) ) }" height="${ bottom }" fill="${ AMBER }" fill-opacity="0.07"/>`;
  }

  for ( const sp of order ) {
    const y = laneY.get( sp.id );
    const py = sp.parent !== null ? laneY.get( sp.parent ) : y;
    const yAt = ( g ) => py + ( y - py ) * ease( ( g - sp.bornGen ) / 40 );
    const pts = [ [ sp.bornGen, 0 ] ].concat( sp.history.filter( ( h ) => h[ 0 ] > sp.bornGen ) );
    if ( sp.extinctGen === null && ( !pts.length || pts[ pts.length - 1 ][ 0 ] < view.gen ) ) {
      pts.push( [ view.gen, sp.pop ] );
    }
    const vis = pts.filter( ( p ) => p[ 0 ] >= start - 10 );
    if ( vis.length >= 2 ) {
      const topE = vis.map( ( [ g, n ] ) => `${ X( g ).toFixed( 1 ) },${ ( yAt( g ) - width( n ) / 2 ).toFixed( 1 ) }` );
      const botE = vis.slice().reverse().map( ( [ g, n ] ) => `${ X( g ).toFixed( 1 ) },${ ( yAt( g ) + width( n ) / 2 ).toFixed( 1 ) }` );
      const color = sp.isPlayer ? AMBER : sp.isRival ? BLUE : "#d9d4c7";
      const op = sp.isPlayer || sp.isRival ? ( sp.extinctGen === null ? 0.85 : 0.45 ) : ( sp.extinctGen === null ? 0.3 : 0.15 );
      s += `<polygon points="${ topE.concat( botE ).join( " " ) }" fill="${ color }" fill-opacity="${ op }"><title>${ esc( nm( sp.name ) ) }</title></polygon>`;
    }
    if ( sp.parent !== null && sp.bornGen >= start ) {
      s += `<circle cx="${ X( sp.bornGen ) }" cy="${ py }" r="2.2" fill="${ sp.isPlayer ? "#fff" : "#9aa29a" }"/>`;
    }
    const labelColor = sp.isPlayer ? "#e8e3d7" : sp.isRival ? BLUE : "#8f978f";
    if ( sp.extinctGen !== null ) {
      if ( sp.extinctGen >= start ) {
        s += `<text x="${ X( sp.extinctGen ) + 4 }" y="${ y + 3.5 }" fill="#5f6862" font-size="10">✝ ${ esc( nm( sp.name ) ) }</text>`;
      }
    } else if ( sp.isPlayer || laneH >= 10 ) {
      const split = sp.parent !== null ? ` <tspan fill="#5f6862" font-size="10">split ${ fmt( sp.bornGen ) }</tspan>` : "";
      const mark = sp.isPlayer ? "◉ " : sp.isRival ? "◆ " : "";
      s += `<text x="${ X( end ) + 8 }" y="${ y + 4 }" fill="${ labelColor }" font-size="${ sp.isPlayer ? 12 : 10.5 }">${ mark }${ esc( nm( sp.name ) ) }${ split }</text>`;
    }
  }
  const root = order.find( ( sp ) => sp.isPlayer && sp.parent === null );
  if ( root && start === 0 ) {
    s += `<text x="${ left - 8 }" y="${ laneY.get( root.id ) + 4 }" fill="${ AMBER }" font-size="12" text-anchor="end">◉ founder</text>`;
  }
  const rivalRoot = order.find( ( sp ) => sp.isRival && sp.parent === null );
  if ( rivalRoot && start === 0 && laneH >= 14 ) {
    s += `<text x="${ left - 8 }" y="${ laneY.get( rivalRoot.id ) + 4 }" fill="${ BLUE }" font-size="12" text-anchor="end">◆ rival</text>`;
  }

  // axis
  const span = end - start;
  const step = span > 4000 ? 1000 : span > 1500 ? 500 : span > 600 ? 200 : span > 250 ? 50 : span > 60 ? 20 : 5;
  for ( let g = Math.ceil( start / step ) * step; g <= end; g += step ) {
    s += `<line x1="${ X( g ) }" x2="${ X( g ) }" y1="${ bottom + 4 }" y2="${ bottom + 8 }" stroke="#5f6862"/>`;
    s += `<text x="${ X( g ) }" y="${ H - 2 }" fill="#5f6862" font-size="10" text-anchor="middle">${ fmt( g ) }</text>`;
  }
  s += `<line x1="${ left }" x2="${ X( end ) }" y1="${ bottom + 4 }" y2="${ bottom + 4 }" stroke="#2c3338"/>`;

  svg.setAttribute( "viewBox", `0 0 ${ W } ${ H }` );
  svg.innerHTML = s;
}

function renderTree() {
  treeSvg( $( "#treeSvg" ), state.view, state.treeScale );
}

// ---------- run report ----------

function causeBar( causes ) {
  if ( !causes.length ) {
    return "";
  }
  const top = causes.slice( 0, 4 );
  const rest = 1 - top.reduce( ( a, c ) => a + c.share, 0 );
  const parts = top.map( ( c ) => `<div style="width:${ c.share * 100 }%;background:${ CAUSE_COLORS[ c.cause ] }" title="${ c.cause } ${ Math.round( c.share * 100 ) }%"></div>` );
  if ( rest > 0.005 ) {
    parts.push( `<div style="width:${ rest * 100 }%;background:#5f6862" title="other ${ Math.round( rest * 100 ) }%"></div>` );
  }
  const words = top.map( ( c ) => `${ c.cause } ${ Math.round( c.share * 100 ) }%` ).concat( rest > 0.005 ? [ `other ${ Math.round( rest * 100 ) }%` ] : [] );
  return `<div class="cause-bar">${ parts.join( "" ) }</div><div class="faint small">${ words.join( " · " ) }</div>`;
}

function eventLine( e ) {
  if ( e.type === "volcanic" ) {
    return `<p><span class="ev fast">fast</span>Volcanic winter at gen ${ fmt( e.gen ) } (${ e.duration } gen${ e.duration === 1 ? "" : "s" }, ${ signed( e.dTempC, " °C" ) }, ${ esc( e.where ) }).</p>`;
  }
  const warm = e.dTempC > 0 ? "warmer" : "cooler";
  const wet = e.dMoist > 0 ? "wetter" : "drier";
  return `<p><span class="ev fast">fast</span>Abrupt regional shift at gen ${ fmt( e.gen ) }: the ${ esc( e.where ) } turned ${ warm } and ${ wet } (${ signed( e.dTempC, " °C" ) }) over ${ e.ramp + 1 } gens, lasting ${ e.duration }.</p>`;
}

/** "selected" or "drift" after a gene change, with the spread change when variation collapsed. */
function driverTag( g ) {
  if ( !g.driver ) {
    return "";
  }
  const title = `selection ${ g.selection } over the run, consistency z ${ g.z }` +
    ( g.spreadFrom !== null ? `, spread ${ g.spreadFrom } → ${ g.spreadTo }` : "" );
  return ` <span class="faint" title="${ esc( title ) }">(${ g.driver === "selection" ? "selected" : "drift" })</span>`;
}

function renderReport( r ) {
  $( "#repTitle" ).textContent = `Generations ${ fmt( r.from ) } → ${ fmt( r.to ) }`;
  const c = r.climate;
  let climate = "";
  const trend = c.dTempC < -0.2 ? `Cooling (${ signed( c.dTempC, " °C" ) })` : c.dTempC > 0.2 ? `Warming (${ signed( c.dTempC, " °C" ) })` : "Temperature steady";
  let sea = "";
  if ( c.seaMetres ) {
    sea = ` Sea level ${ signed( c.seaMetres, " m" ) }`;
    if ( c.regionsAfter < c.regionsBefore ) {
      sea += `: land bridges joined landmasses (${ c.regionsBefore } → ${ c.regionsAfter })`;
    } else if ( c.regionsAfter > c.regionsBefore ) {
      sea += `: the sea cut land apart (${ c.regionsBefore } → ${ c.regionsAfter } landmasses)`;
    }
    sea += ".";
  }
  climate += `<p><span class="ev slow">slow</span>${ trend }. ${ esc( c.phase ) }.${ sea }</p>`;
  climate += c.events.map( eventLine ).join( "" );

  const L = r.lineage;
  let lin = `<p><b>${ L.speciesAlive } species, ${ fmt( L.popAfter ) }</b> <span class="${ L.change >= 0 ? "up" : "down" }">(${ signed( L.change, "%" ) })</span>.</p>`;
  if ( L.died ) {
    lin += `<p><b class="down">Your lineage died out.</b></p>`;
  }
  for ( const n of L.newSpecies ) {
    lin += `<p><b class="y">New species:</b> <i>${ esc( nm( n.name ) ) }</i> split from ${ esc( nm( n.parent ) ) } in the ${ esc( n.where ) } at gen ${ fmt( n.gen ) }.</p>`;
  }
  for ( const x of L.extinct ) {
    lin += `<p><b class="down">Extinct:</b> ${ esc( nm( x.name ) ) } at gen ${ fmt( x.gen ) }${ x.cause ? ` (last deaths mostly ${ x.cause })` : "" }.</p>`;
  }
  if ( L.gained.count ) {
    lin += `<p><b>Moved:</b> into ${ L.gained.count } new tile${ L.gained.count === 1 ? "" : "s" }, mostly ${ esc( L.gained.area ) }.</p>`;
  }
  if ( L.lost.count ) {
    lin += `<p><b>Lost:</b> ${ L.lost.count } tile${ L.lost.count === 1 ? "" : "s" }, mostly ${ esc( L.lost.area ) }.</p>`;
    lin += L.lost.causes.length ? causeBar( L.lost.causes ) : "";
  } else if ( L.causes.length ) {
    lin += `<div class="faint small">deaths in your lineage this run:</div>` + causeBar( L.causes );
  }
  if ( L.topPredator ) {
    lin += `<p class="small">Most caught by: ${ esc( nm( L.topPredator.name ) ) } (${ fmt( L.topPredator.kills ) }).</p>`;
  }
  const featured = L.newSpecies[ 0 ] ? L.newSpecies[ 0 ].id : state.view.species.filter( ( s ) => s.isPlayer && s.pop ).sort( ( a, b ) => b.pop - a.pop )[ 0 ]?.id;

  let rivalRow = "";
  if ( r.rival ) {
    const R = r.rival;
    let rv = `<p><b>${ R.speciesAlive } species, ${ fmt( R.popAfter ) }</b> <span class="${ R.change >= 0 ? "up" : "down" }">(${ signed( R.change, "%" ) })</span>.</p>`;
    if ( R.diedFirst ) {
      rv += `<p><b class="up">The rival's lineage died out. Yours lives on.</b> The game goes on until your lineage ends.</p>`;
    } else if ( R.died ) {
      rv += `<p><b class="down">The rival's lineage died out.</b></p>`;
    }
    for ( const n of R.newSpecies ) {
      rv += `<p><b class="rv">New species:</b> <i>${ esc( nm( n.name ) ) }</i> split from ${ esc( nm( n.parent ) ) } in the ${ esc( n.where ) } at gen ${ fmt( n.gen ) }.</p>`;
    }
    if ( R.causes.length ) {
      rv += `<div class="faint small">deaths in the rival's lineage this run:</div>` + causeBar( R.causes );
    }
    rivalRow = `<div class="report-row"><span class="label rv">AI rival</span><div>${ rv }</div></div>`;
  }

  const others = r.others.slice( 0, 8 ).map( ( o ) => {
    if ( o.extinct ) {
      return `<p>${ esc( nm( o.name ) ) } <b class="down">extinct</b> at gen ${ fmt( o.extinctGen ) }${ o.extinctCause ? ` (last deaths mostly ${ o.extinctCause })` : "" }.</p>`;
    }
    if ( o.isNew ) {
      return `<p><b>New:</b> ${ esc( nm( o.name ) ) } split from ${ esc( nm( o.parent ) ) } in the ${ esc( o.where ) } (${ fmt( o.popAfter ) }).</p>`;
    }
    return `<p>${ esc( nm( o.name ) ) } <span class="${ o.change > 1 ? "up" : o.change < -1 ? "down" : "flat" }">${ signed( o.change, "%" ) }</span> <span class="faint">(${ fmt( o.popAfter ) })</span></p>`;
  } ).join( "" ) || "<p class=\"faint\">No other species.</p>";

  const changes = r.changes.map( ( ch ) => `<p>${ ch.isPlayer ? `<i class="y">${ esc( nm( ch.name ) ) }</i>` : ch.isRival ? `<i class="rv">${ esc( nm( ch.name ) ) }</i>` : esc( nm( ch.name ) ) }: ` +
    ch.genes.map( ( g ) => `${ g.label.toLowerCase() } <span class="mono">${ g.from } → ${ g.to }</span>${ driverTag( g ) }` ).join( ", " ) + ".</p>" ).join( "" ) ||
    "<p class=\"faint\">No gene mean moved by 3 or more.</p>";

  $( "#repBody" ).innerHTML = `
    <div class="report-row"><span class="label">Climate</span><div>${ climate }</div></div>
    <div class="report-row"><span class="label y">Your lineage</span><div class="rep-lineage"><div>${ lin }</div><div class="rep-portrait">${ featured !== undefined ? `<div class="fig-box"><canvas id="repFig"></canvas></div>` : "" }</div></div></div>
    ${ rivalRow }
    <div class="report-row"><span class="label">Others</span><div>${ others }</div></div>
    <div class="report-row"><span class="label">Changes</span><div>${ changes }</div></div>
    <div class="src">Every line comes from logged data: event records, population counts, death causes and gene means. <i>Selected</i> means the breeders carried more of the change generation after generation. <i>Drift</i> means chance.</div>`;
  $( "#reportModal" ).classList.add( "open" );
  if ( featured !== undefined ) {
    const sp = speciesById( featured );
    requestAnimationFrame( () => figureCanvas( $( "#repFig" ), sp.genes, sp.color, { zoom: 1 } ) );
  }
}

// ---------- species card ----------

function ribbonFromCodons( codons, mark ) {
  let gi = 0;
  return GENE_GROUPS.map( ( grp, ci ) => `<span class="cg">${ grp.genes.map( ( [ k, label ] ) => {
    const html = `<span class="cd${ mark && mark.has( k ) ? " mut" : "" }" title="${ label }" style="color:${ CHROMOSOMES[ ci ].color }">${ codons[ gi ] }</span>`;
    gi++;
    return html;
  } ).join( "" ) }</span>` ).join( "" );
}

function openCard( id ) {
  const sp = speciesById( id );
  state.cardSp = id;
  const base = sp.founderGenes;
  const keys = GENE_KEYS;
  const rows = keys
    .map( ( k ) => [ k, base[ k ], sp.genes[ k ] ] )
    .sort( ( a, b ) => Math.abs( b[ 2 ] - b[ 1 ] ) - Math.abs( a[ 2 ] - a[ 1 ] ) )
    .slice( 0, 8 );
  const mutated = new Set( keys.filter( ( k, i ) => sp.codons[ i ] !== sp.founderCodons[ i ] ) );
  const firstWord = ( sp.isPlayer || sp.isRival ) && sp.parent === null ? "Founder" : "At split";
  const habitat = sp.bornWhere ? `, from the ${ sp.bornWhere }` : "";
  const who = sp.isPlayer ? "<span class='y'>your lineage</span>" : sp.isRival ? "<span class='rv'>AI rival's lineage</span>" : "other species";
  $( "#cardTitle" ).innerHTML =
    `${ sp.isPlayer || sp.isRival ? `<i>${ esc( nm( sp.name ) ) }</i>` : esc( nm( sp.name ) ) } <span class="muted card-sub">${ who }${ esc( habitat ) }</span>`;
  // the rival's own words about its design, shown on its founder only: text, never used by the simulation
  const plan = sp.isRival && sp.parent === null && state.settings.rival && state.settings.rival.plan
    ? `<div class="label">The rival's plan at setup</div><div class="rival-plan">${ esc( state.settings.rival.plan ) }</div>`
    : "";

  const recent = sp.causesRecent.slice( 0, 4 );
  const earlier = new Map( sp.causesEarlier.map( ( c ) => [ c.cause, c.share ] ) );
  const whyItems = recent.map( ( c ) => {
    const e = earlier.get( c.cause );
    const now = Math.round( c.share * 100 );
    return `${ c.cause } <span class="mono">${ e !== undefined ? Math.round( e * 100 ) + "% → " : "" }${ now }%</span>`;
  } );
  const why = whyItems.length
    ? `<div class="why"><div class="label">Why: deaths in its range${ earlier.size ? ", the 200 gens before and the last 200" : ", last 200 gens" }</div><div class="why-row">${ whyItems.join( "" ) }</div></div>`
    : `<div class="why"><div class="label">Deaths</div><span class="faint">No deaths logged yet.</span></div>`;

  const status = sp.extinctGen !== null
    ? `extinct at gen ${ fmt( sp.extinctGen ) }${ sp.extinctCause ? ` (${ sp.extinctCause })` : "" }`
    : `${ fmt( sp.pop ) } now, peak ${ fmt( sp.peak ) }, ~${ fmt( sp.depth ) } generations deep`;

  const ai = aiName( sp.name );
  const named = ai
    ? `<p class="sp-desc">${ esc( ai.description ) }</p><div class="faint small sp-trait">Trait name ${ esc( sp.name ) } · named by ${ esc( MODEL_LABEL ) }</div>`
    : "";

  $( "#cardBody" ).innerHTML = `
    ${ named }
    <div class="figs-compare">
      <div id="figA"></div>
      <div class="arrow">→</div>
      <div id="figB"></div>
    </div>
    <div class="label">Sequence</div>
    <div class="seq">
      <span class="faint">${ firstWord }</span><div class="ribbon dim">${ ribbonFromCodons( sp.founderCodons, mutated ) }</div>
      <span class="faint">Today</span><div class="ribbon">${ ribbonFromCodons( sp.codons, mutated ) }</div>
    </div>
    <div class="faint small seq-note">${ mutated.size } of 15 codons changed. Groups, left to right: I Body, II Mobility, III Surface, IV Defence, V Feeding.</div>
    <div class="pheno card-pheno">${ esc( sp.words ) }</div>
    <table class="traits">
      <tr><th>Trait</th><th class="num">${ firstWord }</th><th class="num">Today</th><th class="num">Δ</th></tr>
      ${ rows.map( ( [ k, a, b ] ) => {
        const d = b - a;
        const cls = d > 0 ? "up" : d < 0 ? "down" : "flat";
        return `<tr><td>${ GENE_LABELS[ k ] }</td><td class="num">${ a }</td><td class="num">${ b }</td><td class="num ${ cls }">${ d > 0 ? "+" + d + " ▲" : d < 0 ? "−" + -d + " ▼" : "0" }</td></tr>`;
      } ).join( "" ) }
    </table>
    ${ why }
    <p class="small">${ status }</p>
    ${ plan }`;
  $( "#cardAncestor" ).disabled = sp.parent === null;
  $( "#cardModal" ).classList.add( "open" );
  requestAnimationFrame( () => {
    // The founder's figure, then today's.
    const figure = ringOf( sp );
    const before = `${ firstWord.toLowerCase() } · gen ${ fmt( sp.bornGen ) }`;
    const after = sp.extinctGen !== null ? "last seen · gen " + fmt( sp.extinctGen ) : "today · gen " + fmt( state.view.gen );
    // both figures share one scale, and today's carries the founder's outline, so changes show
    const figA = { ...figure, compare: sp.genes };
    const figB = { ...figure, compare: sp.founderGenes, ghost: true, ghostLabel: firstWord.toLowerCase() };
    // founders have no birthplace: they get the range the species holds now
    const promptA = { name: nm( sp.name ), habitat: sp.bornWhere || habitatText( sp ) || null };
    const promptB = { name: nm( sp.name ), habitat: habitatText( sp ) || null };
    portraitSlot( $( "#figA" ), { color: sp.color, figure: figA, tag: before, prompt: promptA } ).set( sp.founderGenes );
    portraitSlot( $( "#figB" ), { color: sp.color, figure: figB, tag: after, prompt: promptB } ).set( sp.genes );
  } );
}

// ---------- end screen ----------

function openEnd() {
  const lin = state.view.lineage;
  $( "#endBody" ).innerHTML = `
    <div class="end-stats">
      <div><span class="label">Survived</span><b>${ fmt( lin.extinctGen ) }</b><span class="faint small">generations</span></div>
      <div><span class="label">Peak population</span><b>${ fmt( lin.peak ) }</b></div>
      <div><span class="label">Species produced</span><b>${ lin.produced }</b></div>
      <div><span class="label">Final decline</span><b>${ esc( lin.finalCause || "–" ) }</b></div>
    </div>
    ${ endRival() }
    <svg id="endTree"></svg>`;
  $( "#endModal" ).classList.add( "open" );
  requestAnimationFrame( () => treeSvg( $( "#endTree" ), state.view, "all" ) );
}

/** The win screen: the rival's lineage died out while yours is alive. */
function openWin() {
  const rv = state.view.rival;
  const lin = state.view.lineage;
  $( "#winBody" ).innerHTML = `
    <p>The rival's lineage died out at gen ${ fmt( rv.extinctGen ) }${ rv.finalCause ? `, mostly from ${ esc( rv.finalCause ) }` : "" }. Yours lives on with ${ lin.alive } species.</p>
    <div class="end-stats">
      <div><span class="label">Rival survived</span><b>${ fmt( rv.extinctGen ) }</b><span class="faint small">generations</span></div>
      <div><span class="label">Rival peak</span><b>${ fmt( rv.peak ) }</b></div>
      <div><span class="label">Your population</span><b>${ fmt( lin.pop ) }</b></div>
    </div>
    <p class="faint small">The game goes on until your lineage ends.</p>`;
  $( "#winModal" ).classList.add( "open" );
}

/** The end screen's comparison with the rival, when the game had one. */
function endRival() {
  const rv = state.view.rival;
  if ( !rv ) {
    return "";
  }
  const lin = state.view.lineage;
  const verdict = !rv.extinct
    ? "The rival's lineage is still alive."
    : rv.extinctGen < lin.extinctGen ? "You outlasted the rival." : rv.extinctGen > lin.extinctGen ? "The rival outlasted you." : "Both lineages ended in the same generation.";
  return `
    <div class="end-vs">
      <div class="label rv">AI rival · ${ esc( verdict ) }</div>
      <div class="end-stats">
        <div><span class="label">${ rv.extinct ? "Survived" : "Alive at" }</span><b>${ fmt( rv.extinct ? rv.extinctGen : state.view.gen ) }</b><span class="faint small">generations</span></div>
        <div><span class="label">Peak population</span><b>${ fmt( rv.peak ) }</b></div>
        <div><span class="label">Species produced</span><b>${ rv.produced }</b></div>
        <div><span class="label">Final decline</span><b>${ esc( rv.finalCause || "–" ) }</b></div>
      </div>
    </div>`;
}

// ---------- model names ----------

/** The biomes a species lives in now, or where it split off when it has no tiles left. */
function habitatText( sp ) {
  const biomes = [];
  state.view.pieces.forEach( ( ps, i ) => {
    if ( ps.some( ( [ id ] ) => id === sp.id ) ) {
      biomes.push( BIOME_LABELS[ state.planet.tiles[ i ].biome ] );
    }
  } );
  return biomes.length ? habitatOf( biomes ) : sp.bornWhere;
}

let redraw = 0;

/** A new name arrived: redraw what shows names, once per frame. */
function refreshNames() {
  if ( redraw || !state.view ) {
    return;
  }
  redraw = requestAnimationFrame( () => {
    redraw = 0;
    renderList();
    renderTree();
    if ( $( "#cardModal" ).classList.contains( "open" ) && state.cardSp !== null ) {
      openCard( state.cardSp );
    }
    if ( $( "#reportModal" ).classList.contains( "open" ) && state.report ) {
      renderReport( state.report );
    }
    if ( $( "#endModal" ).classList.contains( "open" ) ) {
      treeSvg( $( "#endTree" ), state.view, "all" );
    }
  } );
}

// ---------- applying results ----------

function apply( res, opts = {} ) {
  state.view = res.view;
  state.report = res.report;
  state.history = res.history;
  state.index = res.index;
  state.occupants = occupants( res.view, res.report );
  state.pieces = piecesOf( res.view, res.report );
  state.range = null;
  mergeTiles( res.view );
  renderHeader();
  renderHistory();
  renderList();
  renderTree();
  drawRunBoard();
  if ( opts.report && res.report ) {
    renderReport( res.report );
  }
  nameSpeciesOf( res.view, habitatText );
  if ( opts.live ) {
    // the rival learns from every game: its record is updated after each run
    saveGame( state.gameId, state.settings.rival, res.view );
  }
  const rv = res.view.rival;
  if ( opts.live && rv && rv.extinct && !res.view.lineage.extinct && !state.winShown ) {
    state.winShown = true;
    openWin();
  }
  if ( opts.live && res.view.lineage.extinct && !state.endShown ) {
    state.endShown = true;
    openEnd();
  }
}

async function run() {
  if ( state.busy ) {
    return;
  }
  state.busy = true;
  renderHistory();
  const overlay = $( "#running" );
  const bar = $( "#runBar" );
  $( "#runN" ).textContent = state.runN;
  bar.style.width = "0";
  overlay.classList.add( "on" );
  state.client.onProgress = ( done, n ) => {
    bar.style.width = ( done / n * 100 ) + "%";
  };
  try {
    const res = await state.client.run( state.runN );
    if ( !res.view.lineage.extinct ) {
      state.endShown = false;
    }
    if ( res.view.rival && !res.view.rival.extinct ) {
      state.winShown = false;
    }
    apply( res, { report: true, live: true } );
  } catch ( err ) {
    alert( "The simulation stopped: " + err.message );
  } finally {
    overlay.classList.remove( "on" );
    state.busy = false;
    renderHistory();
  }
}

async function showHistory( index ) {
  if ( state.busy || index === state.index ) {
    return;
  }
  state.busy = true;
  try {
    const res = await state.client.view( index );
    apply( res );
  } finally {
    state.busy = false;
    renderHistory();
  }
}

function closeModals() {
  $$( ".backdrop.open" ).forEach( ( b ) => b.classList.remove( "open" ) );
}

function wireControls() {
  $$( "#runLen button" ).forEach( ( b ) => {
    b.addEventListener( "click", () => {
      $$( "#runLen button" ).forEach( ( x ) => x.classList.toggle( "on", x === b ) );
      state.runN = +b.dataset.n;
      $( "#runBtn" ).textContent = state.runN === 1 ? "▶ Step 1 generation" : `▶ Run ${ state.runN } generations`;
    } );
  } );
  $( "#runBtn" ).addEventListener( "click", run );
  $( "#openReport" ).addEventListener( "click", () => {
    if ( state.report ) {
      renderReport( state.report );
    }
  } );
  $( "#toSetup" ).addEventListener( "click", () => hooks.toSetup( { newSeed: false } ) );
  $( "#hist" ).addEventListener( "change", ( e ) => showHistory( +e.target.value ) );
  $( "#hist" ).addEventListener( "input", ( e ) => {
    $( "#histVal" ).textContent = "gen " + fmt( state.history[ +e.target.value ].gen );
  } );
  $( "#histPrev" ).addEventListener( "click", () => showHistory( Math.max( 0, state.index - 1 ) ) );
  $( "#histNext" ).addEventListener( "click", () => showHistory( Math.min( state.history.length - 1, state.index + 1 ) ) );

  $$( "[data-close]" ).forEach( ( b ) => {
    b.addEventListener( "click", () => b.closest( ".backdrop" ).classList.remove( "open" ) );
  } );
  $$( ".backdrop" ).forEach( ( bd ) => {
    bd.addEventListener( "click", ( e ) => {
      if ( e.target === bd && bd.id !== "endModal" ) {
        bd.classList.remove( "open" );
      }
    } );
  } );
  document.addEventListener( "keydown", ( e ) => {
    if ( e.key === "Escape" ) {
      closeModals();
    }
  } );

  $( "#showOnBoard" ).addEventListener( "click", () => {
    Object.assign( state.ov, { arrows: true, ghost: true, event: true } );
    $$( "[data-ov]" ).forEach( ( b ) => b.classList.add( "on" ) );
    $( "#reportModal" ).classList.remove( "open" );
    drawRunBoard();
  } );
  $( "#compareFounder" ).addEventListener( "click", () => {
    $( "#reportModal" ).classList.remove( "open" );
    const mine = state.view.species.filter( ( s ) => s.isPlayer ).sort( ( a, b ) => b.pop - a.pop )[ 0 ];
    openCard( mine.id );
  } );
  $( "#cardAncestor" ).addEventListener( "click", () => {
    const sp = speciesById( state.cardSp );
    if ( sp.parent !== null ) {
      openCard( sp.parent );
    }
  } );
  $( "#showRange" ).addEventListener( "click", () => {
    $( "#cardModal" ).classList.remove( "open" );
    state.range = state.cardSp;
    drawRunBoard();
  } );
  $( "#keepWatching" ).addEventListener( "click", () => $( "#endModal" ).classList.remove( "open" ) );
  $( "#restartSeed" ).addEventListener( "click", () => {
    closeModals();
    hooks.restart( state.settings );
  } );
  $( "#newPlanetWin" ).addEventListener( "click", () => {
    closeModals();
    hooks.toSetup( { newSeed: true } );
  } );
  $( "#newPlanetEnd" ).addEventListener( "click", () => {
    closeModals();
    hooks.toSetup( { newSeed: true } );
  } );

  $$( "[data-rlayer]" ).forEach( ( b ) => {
    b.addEventListener( "click", () => {
      $$( "[data-rlayer]" ).forEach( ( x ) => x.classList.toggle( "on", x === b ) );
      state.layer = b.dataset.rlayer;
      drawRunBoard();
    } );
  } );
  $$( "[data-ov]" ).forEach( ( b ) => {
    b.addEventListener( "click", () => {
      state.ov[ b.dataset.ov ] = !state.ov[ b.dataset.ov ];
      b.classList.toggle( "on", state.ov[ b.dataset.ov ] );
      state.range = null;
      drawRunBoard();
    } );
  } );
  $$( "#zoom button" ).forEach( ( b ) => {
    b.addEventListener( "click", () => {
      $$( "#zoom button" ).forEach( ( x ) => x.classList.toggle( "on", x === b ) );
      state.zoom = +b.dataset.z;
      drawRunBoard();
      const wrap = $( "#runBoardWrap" );
      wrap.scrollLeft = ( wrap.scrollWidth - wrap.clientWidth ) * 0.5;
      wrap.scrollTop = ( wrap.scrollHeight - wrap.clientHeight ) * 0.45;
    } );
  } );
  $$( "#treeScale button" ).forEach( ( b ) => {
    b.addEventListener( "click", () => {
      $$( "#treeScale button" ).forEach( ( x ) => x.classList.toggle( "on", x === b ) );
      state.treeScale = b.dataset.s;
      renderTree();
    } );
  } );
  window.addEventListener( "resize", () => {
    if ( !$( "#runScreen" ).hidden && state.view ) {
      drawRunBoard();
      renderTree();
    }
  } );
}

/** hooks: { toSetup({ newSeed }), restart(settings) } */
export function initRun( h ) {
  hooks = h;
  onNamed( refreshNames );
  wireControls();
  wireBoard();
}

/** Starts a new game from start-screen settings. */
export async function startRun( settings ) {
  if ( state.client ) {
    state.client.terminate();
  }
  state.client = new SimClient();
  state.settings = settings;
  state.gameId = `${ Date.now() }-${ settings.seed }`;
  resetNames();
  state.planet = makePlanet( { seed: settings.seed, ...settings.planet } );
  state.endShown = false;
  state.winShown = false;
  state.report = null;
  state.range = null;
  state.busy = true;
  try {
    const res = await state.client.init( settings );
    apply( res );
  } finally {
    state.busy = false;
    renderHistory();
  }
}
