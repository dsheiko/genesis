/**
 * Start screen, the gene lab: genome, specimen, gene editing and the release site.
 * Everything shown here is computed by the same sim modules the run uses:
 * the planet, the Fit layer, the random species and the climate phase.
 * The full board, planet sliders, colonies and other species sit in the planet editor.
 */
import { $, $$, esc } from "./dom.js";
import { drawBoard, pickTile, LEGENDS, BIOME_COLORS } from "../board/board.js";
import { figureCanvas, figureBounds, mix } from "../board/figure.js";
import { createPhenotype } from "../board/phenotype.js";
import {
  GENE_GROUPS, CHROMOSOMES, PRESETS, GENE_KEYS, presetGenes, splitLoci, codon, GI, upkeep, describe, geneArray, mutationRate,
} from "../sim/genome.js";
import { lifespan, breathing } from "../sim/ecology.js";
import { makePlanet, PLANET_PRESETS, PLANET_SLIDERS, BIOME_LABELS, toCelsius } from "../sim/planet.js";
import { makeClimate, climateAt, describePhase, nextPrecessionPeak, CLIMATE_PRESETS, TEMPO_STEPS } from "../sim/climate.js";
import { applyClimate } from "../sim/planet.js";
import { rollOthers, nearWaterMask } from "../sim/species.js";
import { fitMap, EXPERIMENTS } from "../sim/run.js";
import { planetSummary, othersSummary, designKey } from "../ai/rival.js";
import { animalPrompt } from "./prompt.js";
import { rivalStatus, designRival, rivalToggle, setRivalToggle, prepareRival, onRivalProgress } from "../ai/rival-client.js";

/** Founders released per colony; matches the sim's setup. */
const PER_COLONY = 8;

const state = {
  seed: 48213,
  layer: "terrain",
  planet: { ...PLANET_PRESETS[ "Earth-like" ] },
  planetPreset: "Earth-like",
  climatePreset: "earth",
  tempoIndex: 2,
  base: "Generalist",
  loci: {},
  baseLoci: {},
  genes: {},
  // genes last changed by the mutagen, until edited by hand
  mutated: new Set(),
  log: [],
  chromo: 0,
  focus: null,
  mode: "specimen",
  compare: false,
  edited: false,
  diversity: 50,
  colonies: new Set(),
  // true while the colonies are the automatic pick: a genome or planet change moves them
  autoColonies: true,
  othersN: 8,
  othersSeed: 7,
  experiment: "none",
};

let planet = null;
let nearWater = null;
let fit = null;
let boardInfo = null;
let miniInfo = null;
let onStart = null;

/**
 * The AI rival on the start screen. It designs while the player designs; a change to the
 * planet, climate or random species makes the design stale and starts a new one.
 */
const rival = {
  available: false,
  /** The browser can run the model but hasn't downloaded it yet. */
  needsDownload: false,
  /** Download progress 0..1 while the model downloads, else null. */
  progress: null,
  on: false,
  key: null,
  design: null,
  error: null,
  abort: null,
  startedAt: 0,
  debounce: null,
  ticker: null,
  waiting: false,
};

const still = window.matchMedia( "(prefers-reduced-motion: reduce)" ).matches;

// ---------- gene vocabulary ----------

const GENES = GENE_GROUPS.flatMap( ( g, ci ) => g.genes.map( ( [ key, name, lo, hi ] ) => ( { key, name, lo, hi, ci } ) ) );
const GENE = Object.fromEntries( GENES.map( ( g ) => [ g.key, g ] ) );

/** Phenotype zones per gene: [ from, label ]. Thresholds follow describe() and the sim. */
const ZONES = {
  size: [ [ 0, "small" ], [ 34, "medium" ], [ 67, "large" ] ],
  limbs: [ [ 0, "short" ], [ 35, "medium" ], [ 67, "runner" ] ],
  swim: [ [ 0, "land" ], [ 30, "wader" ], [ 60, "aquatic" ] ],
  climb: [ [ 0, "ground" ], [ 15, "scrambler" ], [ 75, "canopy" ] ],
  dig: [ [ 0, "none" ], [ 40, "scratcher" ], [ 67, "burrower" ] ],
  coat: [ [ 0, "thin" ], [ 35, "medium" ], [ 61, "thick" ] ],
  fat: [ [ 0, "lean" ], [ 30, "stores" ], [ 56, "hump" ] ],
  armour: [ [ 0, "soft" ], [ 35, "scutes" ], [ 56, "plated" ] ],
  camo: [ [ 0, "plain" ], [ 35, "mottled" ], [ 61, "patterned" ] ],
  senses: [ [ 0, "basic" ], [ 35, "alert" ], [ 67, "keen" ] ],
  diet: [ [ 0, "herbivore" ], [ 41, "omnivore" ], [ 56, "carnivore" ] ],
  metab: [ [ 0, "slow" ], [ 35, "steady" ], [ 67, "fast" ] ],
  waterRet: [ [ 0, "drinker" ], [ 35, "moderate" ], [ 66, "dry-adapted" ] ],
  lungs: [ [ 0, "small" ], [ 50, "diver-capable" ], [ 75, "large" ] ],
  brood: [ [ 0, "few, strong" ], [ 35, "medium" ], [ 67, "many, weak" ] ],
};

/** What moving a gene up or down does, in the sim's terms. */
const CONSEQ = {
  size: [ "upkeep ×1.2, cold tolerance, longer life", "cheaper, sheds heat, easier prey" ],
  limbs: [ "attack, escape, second migration step", "sure-footed on slopes" ],
  swim: [ "reaches water plants; fins hurt on land", "safer on land" ],
  climb: [ "reaches canopy food, safer on slopes", "less upkeep" ],
  dig: [ "burrow shelter from heat, cold, hunters", "less upkeep" ],
  coat: [ "ideal temperature moves colder", "sheds heat in hot biomes" ],
  fat: [ "larger energy store, rides out lean years", "lighter upkeep" ],
  armour: [ "defence ×0.5 per point; upkeep ×1.1", "cheaper, more vulnerable" ],
  camo: [ "defence scaled by tile cover", "cheap to drop" ],
  senses: [ "more hunt attempts, dark advantage", "less upkeep" ],
  diet: [ "protein dependency rises, plant yield drops", "relies on plants" ],
  metab: [ "more foraging and breeding, shorter life", "longer life, less food" ],
  waterRet: [ "survives dry inland tiles", "must stay near water" ],
  lungs: [ "thin air, diving, holding breath", "less upkeep" ],
  brood: [ "more young, each weaker", "fewer, stronger young" ],
};

const MORPH = {
  swimmer: "Aquatic morphotype",
  burrower: "Digger morphotype",
  climber: "Climber morphotype",
  runner: "Cursorial morphotype",
  armoured: "Armoured morphotype",
  generalist: "Generalist morphotype",
};

const cap = ( s ) => s.charAt( 0 ).toUpperCase() + s.slice( 1 );
const zoneOf = ( k, v ) => ZONES[ k ].reduce( ( a, z ) => ( v >= z[ 0 ] ? z : a ) )[ 1 ];
const geneKeys = ( ci ) => GENE_GROUPS[ ci ].genes.map( ( g ) => g[ 0 ] );
const sum = ( arr ) => arr.reduce( ( a, b ) => a + b, 0 );

// ---------- genome model: 15 genes, 4 loci each, gene = sum of loci ----------

function loadBase( name ) {
  state.base = name;
  const g = presetGenes( name );
  GENE_KEYS.forEach( ( k ) => {
    state.baseLoci[ k ] = splitLoci( g[ k ], k );
    state.loci[ k ] = state.baseLoci[ k ].slice();
  } );
  state.mutated.clear();
  state.log = [];
  syncGenes();
}

function syncGenes() {
  GENE_KEYS.forEach( ( k ) => {
    state.genes[ k ] = sum( state.loci[ k ] );
  } );
}

function baseGene( k ) {
  return sum( state.baseLoci[ k ] );
}

function baseGenes() {
  return Object.fromEntries( GENE_KEYS.map( ( k ) => [ k, baseGene( k ) ] ) );
}

function lociChanged( k ) {
  return state.loci[ k ].some( ( v, i ) => v !== state.baseLoci[ k ][ i ] );
}

function originOf( k ) {
  if ( state.mutated.has( k ) ) {
    return "mutation";
  }
  return lociChanged( k ) ? "edited" : "founder";
}

function stamp() {
  const d = new Date();
  return `${ String( d.getHours() ).padStart( 2, "0" ) }:${ String( d.getMinutes() ).padStart( 2, "0" ) }`;
}

/** Records a change to gene k (from its old value) in the modification log. */
function logChange( k, from, kind ) {
  const to = state.genes[ k ];
  if ( from === to ) {
    return;
  }
  const last = state.log[ 0 ];
  if ( last && last.k === k && last.kind === kind && kind === "edited" ) {
    last.to = to;
    if ( last.to === last.from ) {
      state.log.shift();
    }
    return;
  }
  state.log.unshift( { t: stamp(), k, from, to, kind } );
}

/** Moves all four loci of gene k to a new total, keeping their shape. */
function setGeneTotal( k, target ) {
  const loci = state.loci[ k ];
  let diff = target - sum( loci );
  for ( let n = 0; diff !== 0 && n < 400; n++ ) {
    const order = [ 0, 1, 2, 3 ].sort( ( a, b ) => diff > 0 ? loci[ a ] - loci[ b ] : loci[ b ] - loci[ a ] );
    const j = order[ 0 ];
    if ( diff > 0 && loci[ j ] < 25 ) {
      loci[ j ]++;
      diff--;
    } else if ( diff < 0 && loci[ j ] > 0 ) {
      loci[ j ]--;
      diff++;
    } else {
      break;
    }
  }
}

/** A hand edit of gene k: `change` mutates its loci. Keeps the dragged slider alive. */
function editGene( k, change ) {
  const from = state.genes[ k ];
  change( state.loci[ k ] );
  syncGenes();
  state.mutated.delete( k );
  state.focus = k;
  logChange( k, from, "edited" );
  onGenomeChanged( k );
}

function onGenomeChanged( liveKey ) {
  if ( liveKey ) {
    renderLive( liveKey );
  } else {
    renderGenome();
  }
  refreshFit();
  fitColonies();
  drawBoards();
  renderSite();
  renderManifest();
  if ( !state.edited ) {
    state.edited = true;
    $( "#fitChip" ).classList.add( "pulse" );
  }
}

function mutagen() {
  const rnd = Math.random;
  const changed = [];
  const n = 2 + Math.floor( rnd() * 3 );
  for ( let i = 0; i < n; i++ ) {
    const k = GENE_KEYS[ Math.floor( rnd() * GENE_KEYS.length ) ];
    const li = Math.floor( rnd() * 4 );
    // mostly small steps, rarely a large jump
    const big = rnd() < 0.15;
    const step = ( rnd() < 0.5 ? -1 : 1 ) * ( big ? 8 + Math.floor( rnd() * 8 ) : 1 + Math.floor( rnd() * 3 ) );
    const from = state.genes[ k ];
    state.loci[ k ][ li ] = Math.max( 0, Math.min( 25, state.loci[ k ][ li ] + step ) );
    syncGenes();
    if ( state.genes[ k ] !== from ) {
      state.mutated.add( k );
      logChange( k, from, "mutation" );
      changed.push( [ k, li ] );
    }
  }
  if ( !changed.length ) {
    return;
  }
  const first = changed[ 0 ][ 0 ];
  state.chromo = GENE[ first ].ci;
  state.focus = first;
  onGenomeChanged();
  changed.forEach( ( [ k, li ] ) => {
    $( `#seq [data-gene="${ k }"]` )?.classList.add( "flash" );
    $$( `[data-inst="${ k }"] .lc span` )[ li ]?.classList.add( "flash" );
  } );
}

// ---------- 01 genome ----------

function renderStrains() {
  $( "#strains" ).innerHTML = Object.keys( PRESETS ).map( ( n ) =>
    `<button class="chip${ n === state.base ? " on" : "" }" data-strain="${ esc( n ) }">${ esc( n ) }</button>` ).join( "" );
}

function renderSeq() {
  let changed = 0;
  $( "#seq" ).innerHTML = CHROMOSOMES.map( ( ch, ci ) => {
    const cods = GENES.filter( ( g ) => g.ci === ci ).map( ( g ) => {
      const c = codon( state.loci[ g.key ], GI[ g.key ] );
      const o = originOf( g.key );
      if ( o !== "founder" ) {
        changed++;
      }
      const letters = c.split( "" ).map( ( n ) => `<span class="n${ n }">${ n }</span>` ).join( "" );
      return `<span class="cd ${ o }" data-gene="${ g.key }" title="${ g.name } · ${ state.genes[ g.key ] }">${ letters }</span>`;
    } ).join( "<span class=\"faint\">·</span>" );
    return `<div class="row"><span class="coord">${ ch.num }</span>${ cods }</div>`;
  } ).join( "" );
  $( "#seqStat" ).textContent = changed ? `${ changed } altered` : "unaltered";
}

function renderKaryo() {
  const BAND_H = 16;
  $( "#karyo" ).innerHTML = CHROMOSOMES.map( ( ch, ci ) => {
    const genes = GENES.filter( ( g ) => g.ci === ci );
    const half = Math.round( genes.length / 2 );
    const h = genes.length * BAND_H + 18;
    const cen = half * BAND_H + 8;
    const bands = genes.map( ( g, i ) => {
      const v = state.genes[ g.key ];
      const y = 6 + i * BAND_H + ( i >= half ? 6 : 0 );
      const o = originOf( g.key );
      const stroke = o === "edited" ? "var(--amber)" : o === "mutation" ? "var(--red)" : "none";
      const isFocus = state.focus === g.key;
      return `<rect class="band" data-band="${ g.key }" x="2" y="${ y }" width="20" height="${ BAND_H - 3 }" rx="2"
        fill="${ ch.color }" opacity="${ ( 0.22 + v / 100 * 0.78 ).toFixed( 2 ) }"
        stroke="${ isFocus ? "#fff" : stroke }" stroke-width="${ isFocus || stroke !== "none" ? 1.4 : 0 }"/>`;
    } ).join( "" );
    return `<button class="kc${ ci === state.chromo ? " on" : "" }" data-ch="${ ci }" style="--c:${ ch.color }" title="Open chromosome ${ ch.num }, ${ ch.name }">
      <svg width="24" height="${ h }" viewBox="0 0 24 ${ h }">
        <rect x="1" y="1" width="22" height="${ cen - 3 }" rx="10" fill="none" stroke="${ ch.color }" stroke-opacity="0.35"/>
        <rect x="1" y="${ cen + 2 }" width="22" height="${ h - cen - 3 }" rx="10" fill="none" stroke="${ ch.color }" stroke-opacity="0.35"/>
        ${ bands }
      </svg>
      <span class="num">${ ch.num }</span><span class="nm">${ ch.name }</span>
    </button>`;
  } ).join( "" );
}

function renderLog() {
  const items = state.log.slice( 0, 6 );
  $( "#log" ).innerHTML = items.length ? items.map( ( e ) => {
    const g = GENE[ e.k ];
    return `<li><span class="t">${ e.t }</span><span>${ CHROMOSOMES[ g.ci ].num }.${ g.name } ${ e.from }→${ e.to }</span><span class="tag ${ e.kind }">${ e.kind === "mutation" ? "mut" : "edit" }</span></li>`;
  } ).join( "" ) : "<li><span class=\"t\">--:--</span><span>No modifications. Founder as strain.</span><span></span></li>";
  $( "#logCount" ).textContent = `${ state.log.length } ${ state.log.length === 1 ? "entry" : "entries" }`;
}

function renderDiversity() {
  const d = state.diversity / 100 * 4;
  $( "#divVal" ).textContent = d === 0 ? "0" : "±" + d.toFixed( 1 ).replace( ".0", "" );
  $( "#divUnit" ).textContent = d === 0 ? "CLONES" : "/ LOCUS";
}

// a slow double helix, coloured by the current codons
function drawHelix( t ) {
  const helix = $( "#helix" );
  const w = helix.clientWidth;
  const h = helix.clientHeight;
  if ( !w ) {
    return;
  }
  const dpr = window.devicePixelRatio || 1;
  if ( helix.width !== w * dpr ) {
    helix.width = w * dpr;
    helix.height = h * dpr;
  }
  const ctx = helix.getContext( "2d" );
  ctx.setTransform( dpr, 0, 0, dpr, 0, 0 );
  ctx.clearRect( 0, 0, w, h );
  const cols = { A: "#7fd4a0", C: "#6fc3c9", G: "#e2bc5f", T: "#d98a7c" };
  const seq = GENE_KEYS.map( ( k ) => codon( state.loci[ k ], GI[ k ] ) ).join( "" );
  const n = 44;
  for ( let i = 0; i < n; i++ ) {
    const x = 6 + i * ( w - 12 ) / ( n - 1 );
    const a = i * 0.42 + t * 0.0009;
    const y1 = h / 2 + Math.sin( a ) * ( h * 0.36 );
    const y2 = h / 2 - Math.sin( a ) * ( h * 0.36 );
    const depth = ( Math.cos( a ) + 1 ) / 2;
    ctx.strokeStyle = cols[ seq[ i % seq.length ] ];
    ctx.globalAlpha = 0.18 + depth * 0.5;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo( x, y1 );
    ctx.lineTo( x, y2 );
    ctx.stroke();
    ctx.globalAlpha = 0.35 + depth * 0.65;
    ctx.fillStyle = "#cfe3d8";
    ctx.beginPath();
    ctx.arc( x, y1, 1.2 + depth, 0, Math.PI * 2 );
    ctx.fill();
    ctx.globalAlpha = 0.35 + ( 1 - depth ) * 0.65;
    ctx.beginPath();
    ctx.arc( x, y2, 1.2 + ( 1 - depth ), 0, Math.PI * 2 );
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

let helixRunning = false;
function helixLoop( t ) {
  if ( $( "#startScreen" ).hidden ) {
    helixRunning = false;
    return;
  }
  drawHelix( t );
  if ( still ) {
    helixRunning = false;
    return;
  }
  requestAnimationFrame( helixLoop );
}
function startHelix() {
  if ( !helixRunning ) {
    helixRunning = true;
    requestAnimationFrame( helixLoop );
  }
}

// ---------- 02 specimen ----------

/** The release tile the Environment view stands on: the first colony, else the best fit. */
function releaseTile() {
  if ( !planet ) {
    return null;
  }
  const first = [ ...state.colonies ][ 0 ];
  if ( first !== undefined ) {
    return planet.tiles[ first ];
  }
  let best = 0;
  fit.forEach( ( f, i ) => {
    if ( f > fit[ best ] ) {
      best = i;
    }
  } );
  return planet.tiles[ best ];
}

function renderSpecimen() {
  const g = state.genes;
  const ph = createPhenotype( g );
  $( "#morph" ).textContent = MORPH[ ph.archetype ] || "Founder morphotype";
  $( "#morphDesc" ).textContent = cap( describe( g ) ) + ".";

  const v = $( "#viewer" );
  v.className = "viewer" + ( state.mode === "anatomy" ? " anatomy" : state.mode === "env" ? " env" : "" );
  const tile = releaseTile();
  if ( tile ) {
    const soil = BIOME_COLORS[ tile.biome ] || "#6e4b2c";
    v.style.setProperty( "--soil", soil );
    v.style.setProperty( "--sky", mix( soil, tile.temp > 0.6 ? "#e8d3a8" : tile.temp < 0.35 ? "#cfdfe8" : "#bcd3c4", 0.6 ) );
  }
  const cmp = state.compare ? { compare: baseGenes(), ghost: true, ghostLabel: "base strain" } : {};
  figureCanvas( $( "#specimen" ), g, null, {
    zoom: 1.5,
    plinth: state.mode === "specimen",
    ring: "#244a3c",
    ringInner: "#0d1714",
    ...cmp,
  } );

  const arr = geneArray( g );
  const life = lifespan( arr );
  const breath = breathing( arr );
  const id = $( "#specId" ).textContent;
  const scan = state.mode === "anatomy" ? "internal" : state.mode === "env" ? "in situ" : "external";
  $( "#hudTl" ).innerHTML = `Scan · ${ scan }<br><span>${ esc( id ) } · ${ ph.archetype }</span>`;
  $( "#hudTr" ).innerHTML = `Mass class ${ g.size < 34 ? "S" : g.size > 66 ? "L" : "M" }<br><span>Breathing · ${ breath }</span>`;
  $( "#hudBr" ).innerHTML = state.mode === "env" && tile
    ? `${ BIOME_LABELS[ tile.biome ] }<br><span>${ Math.round( toCelsius( tile.temp ) ) } °C · moisture ${ tile.moist.toFixed( 2 ) }</span>`
    : `Lifespan ${ life.toFixed( 1 ) } gen<br><span>Upkeep ${ Math.round( upkeep( g ) ) }%</span>`;

  // anatomy markers, placed in figure units around the ground point
  const b = figureBounds( g );
  const pct = ( fx ) => ( ( fx - b.minX ) / ( b.maxX - b.minX ) ) * 70 + 15;
  $( "#marks" ).innerHTML = [
    [ pct( b.maxX - 3 ), 30, `Skull · senses ${ g.senses }`, "" ],
    [ pct( ( b.minX + b.maxX ) / 2 ), 20, `Thorax · lungs ${ g.lungs }`, "" ],
    [ pct( b.minX + 4 ), 38, `Fat store · ${ g.fat }`, "left" ],
    [ pct( b.maxX - 6 ), 74, `Forelimb · dig ${ g.dig }`, "" ],
    [ pct( b.minX + 7 ), 72, `Gut · ${ zoneOf( "diet", g.diet ) }`, "left" ],
  ].map( ( [ x, y, t, cls ] ) => `<span class="mark-pt ${ cls }" style="left:${ x }%;top:${ y }%">${ t }</span>` ).join( "" );

  const cell = ( label, val ) => `<div><span class="tech">${ label }</span><b>${ val }</b></div>`;
  $( "#dossier" ).innerHTML = [
    cell( "Body size", cap( zoneOf( "size", g.size ) ) ),
    cell( "Coat", cap( zoneOf( "coat", g.coat ) ) ),
    cell( "Diet", cap( zoneOf( "diet", g.diet ) ) ),
    cell( "Locomotion", g.swim > 66 ? "Swimming" : g.dig > 66 ? "Burrowing" : g.climb > 66 ? "Climbing" : g.limbs > 66 ? "Running" : "Walking" ),
    cell( "Breathing", cap( breath ) ),
    cell( "Lifespan", `${ life.toFixed( 1 ) } gen` ),
  ].join( "" );
}

/** The specimen as a text prompt for an image model, with the release site as its habitat. */
function specimenPrompt() {
  const tile = releaseTile();
  return animalPrompt( state.genes, {
    name: $( "#specId" ).textContent,
    habitat: tile ? BIOME_LABELS[ tile.biome ] : null,
    tempC: tile ? toCelsius( tile.temp ) : null,
  } );
}

/** Puts text on the clipboard. Falls back to a hidden textarea where the Clipboard API is missing (plain http). */
async function copyText( text ) {
  if ( navigator.clipboard && window.isSecureContext ) {
    await navigator.clipboard.writeText( text );
    return;
  }
  const ta = document.createElement( "textarea" );
  ta.value = text;
  ta.setAttribute( "readonly", "" );
  ta.style.cssText = "position:fixed;top:-1000px;opacity:0";
  document.body.appendChild( ta );
  ta.select();
  const ok = document.execCommand( "copy" );
  ta.remove();
  if ( !ok ) {
    throw new Error( "copy refused" );
  }
}

async function copyPrompt( btn ) {
  const label = btn.dataset.label || ( btn.dataset.label = btn.textContent );
  try {
    await copyText( specimenPrompt() );
    btn.textContent = "✓ Copied";
  } catch ( err ) {
    console.warn( "Prompt copy failed", err );
    btn.textContent = "Copy failed";
  }
  btn.classList.add( "on" );
  clearTimeout( btn.resetTimer );
  btn.resetTimer = setTimeout( () => {
    btn.textContent = label;
    btn.classList.remove( "on" );
  }, 1600 );
}

/** Quick read of the main pressures against this genome, as 0..100 scores. */
function pressures( g ) {
  return [
    [ "Cold", g.coat * 0.55 + g.fat * 0.25 + g.size * 0.2, `coat ${ g.coat }, fat ${ g.fat }` ],
    [ "Heat", ( 100 - g.coat ) * 0.5 + ( 100 - g.size ) * 0.25 + g.waterRet * 0.25, `coat ${ g.coat }, size ${ g.size }` ],
    [ "Dry climate", g.waterRet * 0.6 + g.fat * 0.2 + g.dig * 0.2, `retention ${ g.waterRet }, dig ${ g.dig }` ],
    [ "Water", g.swim * 0.7 + g.lungs * 0.3, `swimming ${ g.swim }` ],
    [ "Thin air", g.lungs * 0.6 + g.climb * 0.2 + g.coat * 0.2, `lungs ${ g.lungs }` ],
    [ "Predators", ( g.armour + g.camo + g.senses + g.limbs ) / 4 * 1.2, `armour ${ g.armour }, senses ${ g.senses }` ],
  ];
}

const passCount = () => pressures( state.genes ).filter( ( [ , v ] ) => v >= 40 ).length;

function renderCompat() {
  $( "#compat" ).innerHTML = pressures( state.genes ).map( ( [ n, v, why ] ) => {
    const r = v >= 58 ? "ok" : v >= 40 ? "mid" : "no";
    const word = { ok: "Pass", mid: "Marginal", no: "Fail" }[ r ];
    const col = { ok: "var(--bio)", mid: "#cdbb55", no: "var(--red)" }[ r ];
    return `<div class="cp"><span>${ n }<small>${ why }</small></span>
      <div class="meter"><i style="width:${ Math.min( 100, v ) }%;background:${ col }"></i></div>
      <span class="tag ${ r }">${ word }</span></div>`;
  } ).join( "" );
}

function renderBudget() {
  const total = upkeep( state.genes );
  const baseTotal = upkeep( baseGenes() );
  const parts = CHROMOSOMES.map( ( ch, ci ) => [ ch, upkeep( state.genes, geneKeys( ci ) ) ] );
  $( "#budgetBar" ).innerHTML = parts.map( ( [ ch, v ] ) =>
    `<div title="${ ch.num } ${ ch.name }: ${ Math.round( v ) }%" style="width:${ v }%;background:${ ch.color }"></div>` ).join( "" ) +
    `<span class="mark" title="base strain" style="left:${ Math.min( 100, baseTotal ) }%"></span>`;
  $( "#budgetLegend" ).innerHTML = parts.map( ( [ ch, v ] ) =>
    `<span style="color:${ ch.color }">${ ch.num } ${ Math.round( v ) }</span>` ).join( "" ) +
    `<span class="faint">strain ${ Math.round( baseTotal ) }</span>`;
  const t = Math.round( total );
  const el = $( "#upkeepVal" );
  el.textContent = t;
  el.style.color = t > 70 ? "var(--red)" : "var(--text)";
  $( "#upkeepNote" ).textContent = "% OF CAPACITY" + ( t > 70 ? " · NEEDS RICH LAND" : t < 35 ? " · FRUGAL" : "" );
}

// ---------- 03 gene editing ----------

function renderTabs() {
  $( "#ctabs" ).innerHTML = CHROMOSOMES.map( ( ch, ci ) =>
    `<button data-ch="${ ci }" class="${ ci === state.chromo ? "on" : "" }" style="--c:${ ch.color }"><b>${ ch.num }</b><span>${ ch.name }</span></button>` ).join( "" );
  const ch = CHROMOSOMES[ state.chromo ];
  const genes = GENES.filter( ( g ) => g.ci === state.chromo );
  const first = GI[ genes[ 0 ].key ];
  $( "#chTitle" ).textContent = GENE_GROUPS[ state.chromo ].label;
  $( "#chSub" ).textContent = `Chromosome ${ ch.num } · ${ genes.length } genes · loci ${ first * 4 + 1 }–${ ( first + genes.length ) * 4 }`;
}

function instHtml( g ) {
  const ch = CHROMOSOMES[ g.ci ];
  const v = state.genes[ g.key ];
  const b = baseGene( g.key );
  const o = originOf( g.key );
  const zones = ZONES[ g.key ];
  const cur = zoneOf( g.key, v );
  const ticks = Array.from( { length: 21 }, ( _, i ) => `<i class="${ i % 5 === 0 ? "maj" : "" }" style="left:${ i * 5 }%"></i>` ).join( "" );
  const fills = zones.map( ( z, i ) => {
    const to = i + 1 < zones.length ? zones[ i + 1 ][ 0 ] : 100;
    return z[ 1 ] === cur ? `<span class="zone-fill" style="left:${ z[ 0 ] }%;width:${ to - z[ 0 ] }%"></span>` : "";
  } ).join( "" );
  const labels = zones.map( ( z, i ) => {
    const to = i + 1 < zones.length ? zones[ i + 1 ][ 0 ] : 100;
    return `<span class="${ z[ 1 ] === cur ? "on" : "" }" style="left:${ ( z[ 0 ] + to ) / 2 }%">${ z[ 1 ] }</span>`;
  } ).join( "" );
  const loci = state.loci[ g.key ];
  const baseLoci = state.baseLoci[ g.key ];
  const gi = GI[ g.key ];
  let effect = "";
  if ( v !== b ) {
    const up = v > b;
    const cost = upkeep( state.genes ) - upkeep( { ...state.genes, [ g.key ]: b } );
    effect = `<div class="effect"><b>${ up ? "▲" : "▼" } ${ b } → ${ v }</b> · ${ CONSEQ[ g.key ][ up ? 0 : 1 ] } · upkeep <span class="${ cost > 0 ? "up" : "dn" }">${ cost > 0 ? "+" : "" }${ cost.toFixed( 1 ) }</span></div>`;
  }
  const lociBars = loci.map( ( x, i ) =>
    `<span data-i="${ i }" tabindex="0" role="slider" aria-label="${ g.name } locus ${ i + 1 }" aria-valuemin="0" aria-valuemax="25" aria-valuenow="${ x }" title="Locus ${ i + 1 }: ${ x } / 25${ x !== baseLoci[ i ] ? `, strain ${ baseLoci[ i ] }` : "" }">` +
    `<i style="width:${ x * 4 }%"></i>${ x !== baseLoci[ i ] ? `<s style="left:${ baseLoci[ i ] * 4 }%"></s>` : "" }</span>` ).join( "" );
  return `<div class="inst${ state.focus === g.key ? " focus" : "" }" data-inst="${ g.key }" style="--c:${ ch.color }">
    <div class="inst-head">
      <b>${ g.name }<span class="coord">${ ch.num }:${ gi * 4 + 1 }–${ gi * 4 + 4 }</span></b>
      <span class="tag ${ o }">${ o }</span>
      <span class="val">${ v }<small>/100</small></span>
    </div>
    <div class="pheno-line"><span>Phenotype <b>${ cap( cur ) }</b></span><span>${ cap( g.lo ) } → ${ cap( g.hi ) }</span></div>
    <div class="scale">
      <div class="ticks">${ fills }${ ticks }<span class="basemark" style="left:${ b }%" title="strain value ${ b }"></span></div>
      <input type="range" min="0" max="100" value="${ v }" data-gene="${ g.key }" aria-label="${ g.name }" title="Moves all four loci together">
      <div class="zones">${ labels }</div>
    </div>
    <div class="loci-row"><span>LOCI</span><div class="lc">${ lociBars }</div><span>${ loci.join( "·" ) }</span><span>${ codon( loci, gi ) }</span></div>
    ${ effect }
  </div>`;
}

function renderInsts() {
  $( "#insts" ).innerHTML = GENES.filter( ( g ) => g.ci === state.chromo ).map( instHtml ).join( "" );
}

/** Refreshes one instrument in place, leaving its slider (which may be dragged) alone. */
function refreshInst( key ) {
  const inst = $( `[data-inst="${ key }"]` );
  if ( !inst ) {
    return;
  }
  const tmp = document.createElement( "div" );
  tmp.innerHTML = instHtml( GENE[ key ] );
  const fresh = tmp.firstElementChild;
  [ ".inst-head", ".pheno-line", ".ticks", ".zones", ".loci-row" ].forEach( ( s ) => inst.querySelector( s ).replaceWith( fresh.querySelector( s ) ) );
  const slider = inst.querySelector( "input" );
  if ( document.activeElement !== slider ) {
    slider.value = state.genes[ key ];
  }
  inst.querySelector( ".effect" )?.remove();
  const eff = fresh.querySelector( ".effect" );
  if ( eff ) {
    inst.appendChild( eff );
  }
  $$( ".inst" ).forEach( ( el ) => el.classList.toggle( "focus", el.dataset.inst === state.focus ) );
}

/** Gene interactions worth knowing about, from the sim's rules. */
function renderLinks() {
  const g = state.genes;
  const out = [];
  if ( g.size + g.metab > 120 ) {
    out.push( [ "cost", "⚡", `<b>Size ${ g.size } + metabolism ${ g.metab }</b>: the two heaviest upkeep genes. First to starve in a lean year.` ] );
  }
  if ( g.size < 40 && g.coat < 45 ) {
    out.push( [ "warn", "❄", `<b>Small body + coat ${ g.coat }</b>: loses heat fast. Cold biomes are lethal.` ] );
  }
  if ( g.dig > 60 ) {
    out.push( [ "good", "◆", `<b>Digging ${ g.dig }</b> shelters from heat, cold and hunters on deep soil, halving temperature risk at best.` ] );
  }
  if ( g.waterRet > 55 ) {
    out.push( [ "good", "◆", `<b>Water retention ${ g.waterRet }</b>: survives dry inland tiles away from shore.` ] );
  }
  if ( g.swim >= 45 && g.swim < 60 ) {
    out.push( [ "warn", "!", `<b>Swimming ${ g.swim }</b> is ${ 60 - g.swim } from 60: past it the founder becomes aquatic, a ${ g.lungs >= 50 ? "diver" : "gill-breather that can't survive on land" }.` ] );
  }
  if ( g.swim >= 60 && g.lungs < 50 ) {
    out.push( [ "warn", "!", `<b>Gill-breather</b>: swimming ${ g.swim }, lungs ${ g.lungs }. Water tiles only.` ] );
  }
  if ( g.diet > 40 && g.diet < 56 ) {
    out.push( [ "cost", "~", "<b>Omnivore</b>: eats both, at a lower yield from each." ] );
  }
  if ( g.diet >= 56 && g.senses < 50 ) {
    out.push( [ "warn", "!", `<b>Hunter with senses ${ g.senses }</b>: fewer hunt attempts, weak in the dark.` ] );
  }
  if ( g.climb >= 15 && g.climb < 40 ) {
    out.push( [ "good", "◆", `<b>Climbing ${ g.climb }</b> reaches part of the canopy food in forests.` ] );
  }
  if ( g.brood > 60 && g.fat < 30 ) {
    out.push( [ "cost", "⚡", "<b>Many young, little fat</b>: booms when food is plentiful, crashes when it isn't." ] );
  }
  $( "#links" ).innerHTML = out.slice( 0, 5 ).map( ( [ c, ic, t ] ) => `<li class="${ c }"><span class="ic">${ ic }</span><span>${ t }</span></li>` ).join( "" ) ||
    "<li><span class=\"ic\">·</span><span>No strong interactions at these values.</span></li>";
}

function stability() {
  const total = upkeep( state.genes );
  if ( total > 70 ) {
    return "STRAINED";
  }
  return passCount() >= 3 ? "STABLE" : "FRAGILE";
}

function renderStability() {
  const s = stability();
  $( "#stab" ).textContent = s;
  $( "#stab" ).style.color = s === "STABLE" ? "var(--bio)" : "var(--red)";
}

function renderMutRate() {
  $( "#mutRate" ).innerHTML = `${ mutationRate( state.planet.radiation ).toFixed( 1 ) } <small>LOCI / BIRTH</small>`;
}

// ---------- render groups ----------

function renderGenome() {
  renderStrains();
  renderSeq();
  renderKaryo();
  renderLog();
  renderSpecimen();
  renderCompat();
  renderBudget();
  renderTabs();
  renderInsts();
  renderLinks();
  renderStability();
}

/** Light re-render while a gene is dragged: keeps the dragged control alive. */
function renderLive( key ) {
  renderSeq();
  renderKaryo();
  renderLog();
  renderSpecimen();
  renderCompat();
  renderBudget();
  refreshInst( key );
  renderLinks();
  renderStability();
}

// ---------- planet ----------

function climateState() {
  return makeClimate( { seed: state.seed, preset: state.climatePreset, tempo: TEMPO_STEPS[ state.tempoIndex ] } );
}

function buildWorld() {
  planet = makePlanet( { seed: state.seed, ...state.planet } );
  applyClimate( planet, climateAt( climateState(), 0 ) );
  nearWater = nearWaterMask( planet );
  refreshFit();
  renderPhase();
  rivalSync();
}

function refreshFit() {
  fit = fitMap( planet, nearWater, state.genes );
}

function renderPhase() {
  const cl = climateState();
  const ph = describePhase( cl, 0 );
  const events = state.climatePreset === "calm" ? "No random events." : "Random events stay random.";
  $( "#phaseNote" ).innerHTML = `${ ph.long }<br>Next precession peak in ${ nextPrecessionPeak( cl, 0 ) }. ${ events }`;
}

function renderPlanetSliders() {
  const host = $( "#planetSliders" );
  host.innerHTML = "";
  PLANET_SLIDERS.forEach( ( [ key, label, lo, hi ] ) => {
    const div = document.createElement( "div" );
    div.className = "field";
    div.innerHTML =
      `<div class="field-head"><span>${ label }</span><span>${ state.planet[ key ] }</span></div>` +
      `<input type="range" min="0" max="100" value="${ state.planet[ key ] }" aria-label="${ label }">` +
      `<div class="ends"><span>${ lo }</span><span>${ hi }</span></div>`;
    const input = div.querySelector( "input" );
    input.addEventListener( "input", () => {
      state.planet[ key ] = +input.value;
      div.querySelector( ".field-head span:last-child" ).textContent = input.value;
      setPlanetPreset( "Custom" );
      if ( key === "radiation" ) {
        renderMutRate();
        renderManifest();
        return;
      }
      buildWorld();
      fitColonies();
      drawBoards();
      renderSite();
      renderManifest();
    } );
    host.appendChild( div );
  } );
}

function setPlanetPreset( name ) {
  state.planetPreset = name;
  const pp = $( "#planetPreset" );
  if ( name === "Custom" && !pp.querySelector( "option[value=\"Custom\"]" ) ) {
    pp.insertAdjacentHTML( "beforeend", "<option value=\"Custom\">Custom</option>" );
  }
  pp.value = name;
}

// ---------- other species ----------

function renderOthers() {
  const list = rollOthers( planet, state.othersN, state.othersSeed );
  const hunters = list.filter( ( s ) => s.meat ).length;
  const host = $( "#othersFigs" );
  host.innerHTML = "";
  if ( $( "#planetModal" ).classList.contains( "open" ) ) {
    list.forEach( ( sp ) => {
      const f = document.createElement( "div" );
      f.className = "fig";
      f.innerHTML = "<canvas></canvas>?";
      f.title = sp.meat ? "Unknown meat eater" : "Unknown plant eater";
      host.appendChild( f );
      figureCanvas( f.querySelector( "canvas" ), sp.genes, sp.color, { ring: "#2c4035", ringInner: "#131f1b", zoom: 0.95 } );
    } );
  }
  rivalSync();
  $( "#mixNote" ).textContent = state.othersN === 0
    ? "No other species. Your founder has the planet to itself, with no predators."
    : `${ state.othersN - hunters } plant eaters, ${ hunters } meat eater${ hunters === 1 ? "" : "s" }. Unnamed until you find them on the board.`;
  renderSite();
}

// ---------- colonies ----------

function scatter() {
  // only tiles close to the genome's best: a swimmer scatters over water, a runner over open land
  const best = Math.max( ...fit );
  const good = planet.tiles.filter( ( t ) => fit[ t.i ] > Math.max( 0.5, best * 0.8 ) ).map( ( t ) => t.i );
  state.colonies.clear();
  state.autoColonies = false;
  for ( let i = 0; i < 3 && good.length; i++ ) {
    state.colonies.add( good.splice( Math.floor( Math.random() * good.length ), 1 )[ 0 ] );
  }
  updateColonies();
}

/** Default colonies: the best-fitting tiles, spread apart. */
function bestColonies() {
  state.colonies.clear();
  state.autoColonies = true;
  const order = planet.tiles.map( ( t ) => t.i ).sort( ( a, b ) => fit[ b ] - fit[ a ] );
  for ( const i of order ) {
    const t = planet.tiles[ i ];
    if ( [ ...state.colonies ].every( ( j ) => Math.hypot( planet.tiles[ j ].x - t.x, planet.tiles[ j ].y - t.y ) > 4 ) ) {
      state.colonies.add( i );
    }
    if ( state.colonies.size === 3 ) {
      break;
    }
  }
}

function pruneColonies() {
  for ( const i of [ ...state.colonies ] ) {
    // fit is 0 only where the founder can't breathe: fish on land, land animals at sea
    if ( fit[ i ] === 0 || ( planet.tiles[ i ].water && fit[ i ] < 0.2 ) ) {
      state.colonies.delete( i );
    }
  }
}

/**
 * Keeps the colonies where the genome can live after a genome or planet change.
 * Automatic colonies move to the new best tiles. Hand-placed ones stay unless the founder
 * can't live there; if none are left, the automatic pick takes over again.
 */
function fitColonies() {
  if ( state.autoColonies ) {
    bestColonies();
  } else {
    const had = state.colonies.size;
    pruneColonies();
    if ( had && !state.colonies.size ) {
      bestColonies();
    }
  }
  updateColonies( false );
}

function updateColonies( redraw = true ) {
  const n = state.colonies.size;
  $( "#colCount" ).textContent = n;
  const btn = $( "#startLife" );
  btn.disabled = !n;
  btn.title = n ? "" : "Place at least one colony first";
  $( "#initNote" ).textContent = n ? "GENERATION 00 · READY" : "NO RELEASE SITE · PLACE A COLONY";
  if ( redraw ) {
    drawBoards();
    renderSite();
    renderManifest();
    if ( state.mode === "env" ) {
      renderSpecimen();
    }
  }
}

// ---------- boards ----------

function drawBoards() {
  drawMiniBoard();
  drawStartBoard();
}

function drawMiniBoard() {
  if ( !planet ) {
    return;
  }
  const wrap = $( ".minimap" );
  const width = wrap.clientWidth - 6;
  if ( width <= 0 ) {
    return;
  }
  miniInfo = drawBoard( $( "#miniBoard" ), planet.tiles, {
    width,
    layer: "terrain",
    colonies: state.colonies,
    colonyGenes: state.genes,
  } );
}

function drawStartBoard() {
  if ( !planet || !$( "#planetModal" ).classList.contains( "open" ) ) {
    return;
  }
  const wrap = $( "#startBoardWrap" );
  const width = Math.max( 300, Math.min( wrap.clientWidth - 36, ( wrap.clientHeight - 20 ) * 1.75 ) );
  boardInfo = drawBoard( $( "#startBoard" ), planet.tiles, {
    width,
    layer: state.layer,
    fit,
    colonies: state.colonies,
    colonyGenes: state.genes,
  } );
  $( "#startLegend" ).innerHTML = LEGENDS[ state.layer ]
    .map( ( [ c, l ] ) => `<span><i style="background:${ c }"></i>${ l }</span>` ).join( "" );
}

function toggleColony( i ) {
  if ( i < 0 ) {
    return;
  }
  if ( state.colonies.has( i ) ) {
    state.colonies.delete( i );
  } else if ( fit[ i ] > 0 ) {
    state.colonies.add( i );
  }
  state.autoColonies = false;
  updateColonies();
}

function wireBoard( canvas, info, tip ) {
  const pick = ( e ) => {
    const r = canvas.getBoundingClientRect();
    return info() ? pickTile( planet.tiles, info(), e.clientX - r.left, e.clientY - r.top ) : -1;
  };
  canvas.addEventListener( "click", ( e ) => toggleColony( pick( e ) ) );
  canvas.addEventListener( "mousemove", ( e ) => {
    const i = pick( e );
    if ( i < 0 ) {
      tip.style.display = "none";
      return;
    }
    const t = planet.tiles[ i ];
    const f = fit[ i ];
    const fitWord = f > 0.5 ? "<span style='color:#78b99a'>can live here</span>" : f > 0.25 ? "<span style='color:#cdbb55'>marginal</span>" : "<span style='color:#d66c61'>can't live here</span>";
    tip.innerHTML =
      `<b>${ BIOME_LABELS[ t.biome ] }</b>${ t.island ? " · island" : "" } <span class="faint">${ t.c },${ t.r }</span><br>` +
      `<span class="muted">${ Math.round( toCelsius( t.temp ) ) } °C · moisture ${ Math.round( t.moist * 100 ) } · food ${ Math.round( t.vegCap * 100 ) }</span><br>` +
      `Your genome: ${ fitWord }`;
    if ( tip.classList.contains( "lab-tip" ) ) {
      tip.style.left = ( e.clientX + 14 ) + "px";
      tip.style.top = ( e.clientY + 12 ) + "px";
    } else {
      const stage = canvas.closest( ".stage" ).getBoundingClientRect();
      tip.style.left = ( e.clientX - stage.left + 14 ) + "px";
      tip.style.top = ( e.clientY - stage.top + 14 ) + "px";
    }
    tip.style.display = "block";
  } );
  canvas.addEventListener( "mouseleave", () => {
    tip.style.display = "none";
  } );
}

function openPlanetEditor() {
  $( "#planetModal" ).classList.add( "open" );
  requestAnimationFrame( () => {
    drawStartBoard();
    renderOthers();
  } );
}

function closePlanetEditor() {
  $( "#planetModal" ).classList.remove( "open" );
  $( "#startTip" ).style.display = "none";
  drawMiniBoard();
}

// ---------- 04 release site and the manifest ----------

function renderSite() {
  if ( !planet ) {
    return;
  }
  const tiles = planet.tiles;
  const land = tiles.filter( ( t ) => !t.water );
  const counts = {};
  // the polar caps are on every planet, so they don't describe this one
  land.filter( ( t ) => t.biome !== "polarIce" ).forEach( ( t ) => {
    counts[ t.biome ] = ( counts[ t.biome ] || 0 ) + 1;
  } );
  const top = Object.entries( counts ).sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 2 ).map( ( [ b ] ) => BIOME_LABELS[ b ] );
  $( "#siteTerrain" ).textContent = top.join( ", " ) || "Open sea";
  const meanT = land.length ? sum( land.map( ( t ) => toCelsius( t.temp ) ) ) / land.length : 0;
  $( "#siteTemp" ).textContent = `${ meanT < 0 ? "Cold" : meanT < 12 ? "Cool" : meanT < 22 ? "Mild" : "Warm" } · ${ Math.round( meanT ) } °C`;
  $( "#siteWater" ).textContent = `${ Math.round( ( tiles.length - land.length ) / tiles.length * 100 ) }% sea`;
  const fitPct = Math.round( fit.filter( ( f ) => f > 0.5 ).length / tiles.length * 100 );
  const fe = $( "#siteFit" );
  fe.textContent = `${ fitPct }%`;
  fe.classList.toggle( "warn", fitPct < 15 );
  $( "#siteCol" ).textContent = `${ state.colonies.size } × ${ PER_COLONY }`;
  $( "#siteOthers" ).textContent = state.othersN;
}

function renderManifest() {
  const edits = GENE_KEYS.filter( ( k ) => originOf( k ) !== "founder" ).length;
  const pass = passCount();
  const stab = stability();
  const n = state.colonies.size;
  const ex = EXPERIMENTS.find( ( e ) => e.id === state.experiment );
  const cells = [
    [ "Experiment", "GX-" + state.seed ],
    [ "Environment", state.planetPreset ],
    [ "Founder", `${ state.base } · ${ edits } altered` ],
    [ "Population", `${ n * PER_COLONY } founders · ${ n } ${ n === 1 ? "colony" : "colonies" }`, !n ],
    [ "Diversity", $( "#divVal" ).textContent + ( state.diversity ? " / locus" : " · clones" ) ],
    [ "Compatibility", `${ pass } / 6`, pass < 4 ],
    [ "Stability", stab, stab !== "STABLE" ],
  ];
  if ( ex && ex.id !== "none" ) {
    cells.push( [ "Protocol", ex.label ] );
  }
  if ( rival.on && rival.available ) {
    cells.push( [ "AI rival", rival.design ? "Ready" : rival.abort ? "Designing" : rival.error ? "No design" : "Waiting", !!rival.error ] );
  }
  $( "#manifest" ).innerHTML = cells.map( ( [ k, v, warn ] ) =>
    `<div><span class="tech">${ k }</span><b class="${ warn ? "warn" : "" }">${ esc( v ) }</b></div>` ).join( "" );
}

function setSeed( seed ) {
  state.seed = seed;
  $( "#seedVal" ).textContent = seed;
  $( "#expId" ).textContent = "GX-" + seed;
  $( "#strainId" ).textContent = "GX-" + seed;
  $( "#specId" ).textContent = `GX-${ seed }-A`;
  $( "#initExp" ).textContent = `Experiment GX-${ seed }`;
}

function rollSeed() {
  setSeed( 10000 + Math.floor( Math.random() * 89999 ) );
  buildWorld();
  bestColonies();
  renderOthers();
  updateColonies();
  renderSpecimen();
}

// ---------- AI rival ----------

function rivalContext() {
  const s = settings( false );
  return { planet: planetSummary( planet, s ), others: othersSummary( rollOthers( planet, state.othersN, state.othersSeed ) ) };
}

function renderRival() {
  const el = $( "#rivalStatus" );
  el.className = "rival-status";
  const secs = Math.round( ( Date.now() - rival.startedAt ) / 1000 );
  if ( !rival.on ) {
    el.textContent = rival.needsDownload
      ? "Off. Turning it on downloads Chrome's built-in model once."
      : "Off. Chrome's built-in model designs a competing founder.";
  } else if ( rival.progress !== null ) {
    el.classList.add( "busy" );
    el.textContent = `Downloading the model… ${ Math.round( rival.progress * 100 ) }%`;
  } else if ( rival.abort ) {
    el.classList.add( "busy" );
    el.textContent = `Designing… ${ secs } s`;
  } else if ( rival.error ) {
    el.classList.add( "err" );
    el.textContent = `No design: ${ rival.error }. Life starts without a rival.`;
  } else if ( rival.design ) {
    el.textContent = "Ready. Its founder appears on the board when life starts.";
  } else {
    el.textContent = "Waiting for the planet to settle…";
  }
  el.title = el.textContent;
  $( "#rivalWaitTime" ).textContent = rival.abort ? `${ secs } s so far.` : "";
  renderManifest();
}

function stopRivalRequest() {
  if ( rival.abort ) {
    rival.abort.abort();
    rival.abort = null;
  }
  clearInterval( rival.ticker );
}

/** Starts a design for the current setup, unless one is already done or running for it. */
async function requestRival() {
  const key = designKey( settings( false ) );
  if ( !rival.on || ( rival.key === key && ( rival.design || rival.abort || rival.error ) ) ) {
    return;
  }
  stopRivalRequest();
  rival.key = key;
  rival.design = null;
  rival.error = null;
  const abort = new AbortController();
  rival.abort = abort;
  rival.startedAt = Date.now();
  rival.ticker = setInterval( renderRival, 1000 );
  renderRival();
  try {
    const design = await designRival( rivalContext(), abort.signal );
    if ( rival.abort === abort ) {
      rival.design = design;
    }
  } catch ( err ) {
    if ( rival.abort === abort ) {
      rival.error = err.message;
      console.warn( "AI rival:", err.message );
    }
  } finally {
    if ( rival.abort === abort ) {
      rival.abort = null;
      clearInterval( rival.ticker );
    }
  }
  renderRival();
  if ( rival.waiting && !rival.abort ) {
    finishRivalWait();
  }
}

/** Called after anything the rival's design depends on changes. Waits until the sliders stop. */
function rivalSync() {
  if ( !rival.on ) {
    return;
  }
  clearTimeout( rival.debounce );
  if ( rival.key !== designKey( settings( false ) ) ) {
    stopRivalRequest();
    rival.design = null;
    rival.error = null;
    rival.key = null;
    renderRival();
    rival.debounce = setTimeout( requestRival, 1500 );
  }
}

function renderExperiments() {
  const ex = $( "#experiment" );
  const list = EXPERIMENTS.filter( ( e ) => !e.needsRival || rival.on );
  if ( !list.some( ( e ) => e.id === state.experiment ) ) {
    state.experiment = "none";
  }
  ex.innerHTML = list.map( ( e ) => `<option value="${ e.id }"${ e.id === state.experiment ? " selected" : "" }>${ esc( e.label ) }</option>` ).join( "" );
}

function setRivalOn( on ) {
  rival.on = on;
  setRivalToggle( on );
  $( "#rivalOn" ).checked = on;
  if ( on ) {
    requestRival();
  } else {
    stopRivalRequest();
    clearTimeout( rival.debounce );
    rival.key = null;
    rival.design = null;
    rival.error = null;
  }
  renderExperiments();
  renderRival();
}

async function initRival() {
  const s = await rivalStatus();
  rival.available = s.status === "ready" || s.status === "download";
  rival.needsDownload = s.status === "download";
  $( "#rivalRow" ).hidden = !rival.available;
  $( "#rivalOn" ).title = rival.available ? `Model: ${ s.model }` : "";
  if ( !rival.available ) {
    console.info( "AI rival off:", s.error );
    return;
  }
  onRivalProgress( ( loaded ) => {
    rival.progress = loaded < 1 ? loaded : null;
    if ( loaded >= 1 ) {
      rival.needsDownload = false;
    }
    renderRival();
  } );
  // the download needs a click, so a saved "on" only comes back once the model is on the device
  setRivalOn( rivalToggle() && !rival.needsDownload );
}

// ---------- initialization sequence and start ----------

function startLife( withRival ) {
  onStart( settings( withRival ) );
}

function finishRivalWait() {
  rival.waiting = false;
  $( "#rivalWait" ).classList.remove( "open" );
  startLife( !!rival.design );
}

let initTimers = [];

/** The Initialize button: a short verification readout, then Initiate biogenesis starts life. */
function openInit() {
  if ( !state.colonies.size ) {
    return;
  }
  if ( rival.on && rival.available && rival.key !== designKey( settings( false ) ) ) {
    // a design for an older setup is redone now, without the debounce
    clearTimeout( rival.debounce );
    requestRival();
  }
  const g = state.genes;
  const pass = passCount();
  const total = upkeep( g );
  const n = state.colonies.size;
  const fitPct = Math.round( fit.filter( ( f ) => f > 0.5 ).length / fit.length * 100 );
  const lines = [
    [ "Founder genome", `${ state.base.toUpperCase() } · 60 LOCI`, "ok" ],
    [ "Genome integrity", stability() === "STABLE" ? "NOMINAL" : stability(), stability() === "STABLE" ? "ok" : "wn" ],
    [ "Genetic diversity", state.diversity ? `${ $( "#divVal" ).textContent } / LOCUS` : "CLONES", "ok" ],
    [ "Metabolic load", `${ Math.round( total ) }%`, total > 70 ? "wn" : "ok" ],
    [ "Environment", `${ state.planetPreset.toUpperCase() } · ${ fitPct }% FIT`, fitPct < 15 ? "wn" : "ok" ],
    [ "Predicted compatibility", `${ pass } / 6`, pass < 4 ? "wn" : "ok" ],
    [ "Mutation rate", `${ mutationRate( state.planet.radiation ).toFixed( 1 ) } LOCI / BIRTH`, "ok" ],
    [ "Population", `${ n * PER_COLONY } INDIVIDUALS · ${ n } ${ n === 1 ? "COLONY" : "COLONIES" }`, "ok" ],
  ];
  if ( rival.on && rival.available ) {
    lines.push( [ "AI rival", rival.design ? "DESIGN READY" : rival.abort ? "STILL DESIGNING" : "NO DESIGN", rival.design ? "ok" : "wn" ] );
  }
  const log = $( "#seqlog" );
  log.innerHTML = "";
  $( "#biogenesis" ).disabled = true;
  $( "#releaseNote" ).textContent = `RELEASE ${ n * PER_COLONY } FOUNDERS`;
  $( "#initModal" ).classList.add( "open" );
  initTimers.forEach( clearTimeout );
  initTimers = lines.map( ( [ k, v, c ], i ) => setTimeout( () => {
    log.insertAdjacentHTML( "beforeend", `<li><span>${ k }</span><b class="${ c }">${ esc( v ) }</b></li>` );
    if ( i === lines.length - 1 ) {
      $( "#biogenesis" ).disabled = false;
      $( "#biogenesis" ).focus();
    }
  }, still ? 0 : 220 * ( i + 1 ) ) );
}

function closeInit() {
  initTimers.forEach( clearTimeout );
  $( "#initModal" ).classList.remove( "open" );
}

function biogenesis() {
  closeInit();
  if ( rival.on && rival.available ) {
    if ( rival.key !== designKey( settings( false ) ) ) {
      clearTimeout( rival.debounce );
      requestRival();
    }
    if ( rival.abort ) {
      rival.waiting = true;
      renderRival();
      $( "#rivalWait" ).classList.add( "open" );
      return;
    }
  }
  startLife( rival.on && !!rival.design );
}

function settings( withRival = false ) {
  return {
    seed: state.seed,
    planet: { ...state.planet },
    climate: { preset: state.climatePreset, tempo: TEMPO_STEPS[ state.tempoIndex ] },
    founderLoci: Object.fromEntries( GENE_KEYS.map( ( k ) => [ k, state.loci[ k ].slice() ] ) ),
    founderGenes: { ...state.genes },
    diversity: state.diversity,
    othersN: state.othersN,
    othersSeed: state.othersSeed,
    colonies: [ ...state.colonies ],
    experiment: state.experiment,
    // the rival's genome is stored with the settings, so a replay never calls the model
    rival: withRival && rival.design ? { ...rival.design } : null,
  };
}

// ---------- wiring ----------

function loadStrain( name ) {
  loadBase( name );
  renderGenome();
  refreshFit();
  // a new base strain starts where it lives best: a swimmer at sea, a runner on open land
  bestColonies();
  updateColonies();
}

/** Drag a locus bar sideways, or use the arrow keys on it. */
function wireLoci() {
  const host = $( "#insts" );
  const target = ( e ) => {
    const bar = e.target.closest( ".lc span" );
    return bar ? [ bar, bar.closest( "[data-inst]" ).dataset.inst, +bar.dataset.i ] : null;
  };
  const setLocus = ( k, i, v ) => {
    if ( v !== state.loci[ k ][ i ] ) {
      editGene( k, ( loci ) => {
        loci[ i ] = v;
      } );
    }
  };
  const fromX = ( bar, e ) => Math.round( Math.max( 0, Math.min( 1, ( e.clientX - bar.getBoundingClientRect().left ) / bar.clientWidth ) ) * 25 );
  let drag = null;
  host.addEventListener( "pointerdown", ( e ) => {
    const t = target( e );
    if ( !t ) {
      return;
    }
    e.preventDefault();
    const [ bar, k, i ] = t;
    drag = { k, i, rect: bar.getBoundingClientRect(), id: e.pointerId };
    host.setPointerCapture( e.pointerId );
    setLocus( k, i, fromX( bar, e ) );
  } );
  host.addEventListener( "pointermove", ( e ) => {
    if ( !drag || e.pointerId !== drag.id ) {
      return;
    }
    // the bar is re-rendered while dragging, so measure against where it started
    const v = Math.round( Math.max( 0, Math.min( 1, ( e.clientX - drag.rect.left ) / drag.rect.width ) ) * 25 );
    setLocus( drag.k, drag.i, v );
  } );
  const end = () => {
    if ( drag ) {
      const { k, i } = drag;
      drag = null;
      $$( `[data-inst="${ k }"] .lc span` )[ i ]?.focus( { preventScroll: true } );
    }
  };
  host.addEventListener( "pointerup", end );
  host.addEventListener( "pointercancel", end );
  host.addEventListener( "keydown", ( e ) => {
    const t = target( e );
    const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5 }[ e.key ];
    if ( !t || !d ) {
      return;
    }
    e.preventDefault();
    const [ , k, i ] = t;
    setLocus( k, i, Math.max( 0, Math.min( 25, state.loci[ k ][ i ] + d ) ) );
    $$( `[data-inst="${ k }"] .lc span` )[ i ]?.focus( { preventScroll: true } );
  } );
}

function focusGene( k ) {
  state.chromo = GENE[ k ].ci;
  state.focus = k;
  renderKaryo();
  renderTabs();
  renderInsts();
  $( `[data-inst="${ k }"]` )?.scrollIntoView( { block: "nearest", behavior: still ? "auto" : "smooth" } );
}

function wire() {
  const screen = $( "#startScreen" );

  // genome: strains, karyotype bands and chromosomes, codons, tabs
  screen.addEventListener( "click", ( e ) => {
    const s = e.target.closest( "[data-strain]" );
    if ( s ) {
      loadStrain( s.dataset.strain );
      return;
    }
    const band = e.target.closest( "[data-band]" );
    if ( band ) {
      focusGene( band.dataset.band );
      return;
    }
    const cd = e.target.closest( "#seq [data-gene]" );
    if ( cd ) {
      focusGene( cd.dataset.gene );
      return;
    }
    const ch = e.target.closest( "[data-ch]" );
    if ( ch ) {
      state.chromo = +ch.dataset.ch;
      state.focus = null;
      renderKaryo();
      renderTabs();
      renderInsts();
      return;
    }
    const m = e.target.closest( "[data-mode]" );
    if ( m ) {
      state.mode = m.dataset.mode;
      $$( "[data-mode]" ).forEach( ( b ) => b.classList.toggle( "on", b === m ) );
      renderSpecimen();
    }
  } );

  // the gene sliders move all four loci together
  $( "#insts" ).addEventListener( "input", ( e ) => {
    const k = e.target.dataset.gene;
    if ( k ) {
      editGene( k, () => setGeneTotal( k, +e.target.value ) );
    }
  } );
  wireLoci();

  // hover readout on karyotype bands
  const tip = $( "#labTip" );
  $( "#karyo" ).addEventListener( "mousemove", ( e ) => {
    const band = e.target.closest( "[data-band]" );
    if ( !band ) {
      tip.style.display = "none";
      return;
    }
    const g = GENE[ band.dataset.band ];
    const v = state.genes[ g.key ];
    const o = originOf( g.key );
    const hist = state.log.filter( ( x ) => x.k === g.key ).map( ( x ) => `${ x.from }→${ x.to }` ).reverse().join( ", " );
    tip.innerHTML = `<b>${ g.name }</b> <span class="tag ${ o }">${ o }</span><div class="mono">${ CHROMOSOMES[ g.ci ].num } · value ${ v } · ${ zoneOf( g.key, v ) }</div>${ hist ? `<div class="mono">history ${ hist }</div>` : "" }`;
    tip.style.display = "block";
    tip.style.left = e.clientX + 14 + "px";
    tip.style.top = e.clientY + 12 + "px";
  } );
  $( "#karyo" ).addEventListener( "mouseleave", () => {
    tip.style.display = "none";
  } );

  const div = $( "#diversity" );
  div.addEventListener( "input", () => {
    state.diversity = +div.value;
    renderDiversity();
    renderManifest();
  } );

  $( "#mutagen" ).addEventListener( "click", mutagen );
  $( "#resetBase" ).addEventListener( "click", () => {
    loadBase( state.base );
    onGenomeChanged();
  } );
  $( "#copyPrompt" ).addEventListener( "click", ( e ) => copyPrompt( e.currentTarget ) );
  $( "#compare" ).addEventListener( "click", ( e ) => {
    state.compare = !state.compare;
    e.currentTarget.classList.toggle( "on", state.compare );
    renderSpecimen();
  } );

  // release site
  const pp = $( "#planetPreset" );
  pp.innerHTML = Object.keys( PLANET_PRESETS ).concat( "Random" ).map( ( n ) => `<option value="${ n }">${ n }</option>` ).join( "" );
  pp.addEventListener( "change", () => {
    const p = PLANET_PRESETS[ pp.value ];
    if ( p ) {
      Object.assign( state.planet, p );
      state.planetPreset = pp.value;
    } else if ( pp.value === "Random" ) {
      Object.keys( state.planet ).forEach( ( k ) => {
        state.planet[ k ] = Math.round( 15 + Math.random() * 70 );
      } );
      setPlanetPreset( "Custom" );
    }
    renderPlanetSliders();
    renderMutRate();
    buildWorld();
    bestColonies();
    renderOthers();
    updateColonies();
  } );

  const cp = $( "#climatePreset" );
  cp.innerHTML = CLIMATE_PRESETS.map( ( c ) => `<option value="${ c.id }"${ c.id === state.climatePreset ? " selected" : "" }>${ c.label }</option>` ).join( "" );
  cp.addEventListener( "change", () => {
    state.climatePreset = cp.value;
    renderPhase();
    rivalSync();
  } );
  const tempo = $( "#tempo" );
  tempo.addEventListener( "input", () => {
    state.tempoIndex = +tempo.value;
    $( "#tempoVal" ).textContent = "×" + TEMPO_STEPS[ state.tempoIndex ];
    buildWorld();
    drawBoards();
    renderSite();
  } );

  $( "#rollSeed" ).addEventListener( "click", rollSeed );
  $( "#newPlanet" ).addEventListener( "click", rollSeed );
  $( "#openPlanet" ).addEventListener( "click", openPlanetEditor );
  $( "#closePlanet" ).addEventListener( "click", closePlanetEditor );
  $( "#planetModal" ).addEventListener( "click", ( e ) => {
    if ( e.target === e.currentTarget ) {
      closePlanetEditor();
    }
  } );

  $$( "[data-layer]" ).forEach( ( b ) => {
    b.addEventListener( "click", () => {
      $$( "[data-layer]" ).forEach( ( x ) => x.classList.toggle( "on", x === b ) );
      b.classList.remove( "pulse" );
      state.layer = b.dataset.layer;
      drawStartBoard();
    } );
  } );

  const othersN = $( "#othersN" );
  othersN.addEventListener( "input", () => {
    state.othersN = +othersN.value;
    $( "#othersVal" ).textContent = othersN.value;
    renderOthers();
    renderManifest();
  } );
  $( "#reroll" ).addEventListener( "click", () => {
    state.othersSeed++;
    renderOthers();
  } );
  $( "#scatter" ).addEventListener( "click", scatter );
  $( "#bestCol" ).addEventListener( "click", () => {
    bestColonies();
    updateColonies();
  } );
  $( "#clearCol" ).addEventListener( "click", () => {
    state.colonies.clear();
    state.autoColonies = false;
    updateColonies();
  } );

  const ex = $( "#experiment" );
  renderExperiments();
  ex.addEventListener( "change", () => {
    state.experiment = ex.value;
    renderManifest();
  } );

  $( "#rivalOn" ).addEventListener( "change", ( e ) => {
    if ( e.target.checked ) {
      // synchronously, inside the click: Chrome downloads the model only from a user gesture
      prepareRival().catch( ( err ) => console.warn( "AI rival:", err.message ) );
    }
    setRivalOn( e.target.checked );
  } );
  $( "#rivalSkip" ).addEventListener( "click", () => {
    stopRivalRequest();
    rival.key = null;
    rival.waiting = false;
    $( "#rivalWait" ).classList.remove( "open" );
    renderRival();
    startLife( false );
  } );
  $( "#rivalWaitBack" ).addEventListener( "click", () => {
    rival.waiting = false;
    $( "#rivalWait" ).classList.remove( "open" );
  } );

  // initialization
  $( "#startLife" ).addEventListener( "click", openInit );
  $( "#abort" ).addEventListener( "click", closeInit );
  $( "#biogenesis" ).addEventListener( "click", biogenesis );

  document.addEventListener( "keydown", ( e ) => {
    if ( e.key !== "Escape" || screen.hidden ) {
      return;
    }
    if ( $( "#initModal" ).classList.contains( "open" ) ) {
      closeInit();
    } else if ( $( "#planetModal" ).classList.contains( "open" ) ) {
      closePlanetEditor();
    }
  } );

  let resizeTimer = null;
  window.addEventListener( "resize", () => {
    clearTimeout( resizeTimer );
    resizeTimer = setTimeout( () => {
      if ( !screen.hidden ) {
        drawBoards();
        renderSpecimen();
      }
    }, 80 );
  } );
}

/** Builds the start screen. `start(settings)` is called when the player initiates biogenesis. */
export function initStart( start ) {
  onStart = start;
  setSeed( state.seed );
  loadBase( "Generalist" );
  wire();
  buildWorld();
  renderPlanetSliders();
  renderMutRate();
  renderDiversity();
  wireBoard( $( "#startBoard" ), () => boardInfo, $( "#startTip" ) );
  wireBoard( $( "#miniBoard" ), () => miniInfo, $( "#labTip" ) );
  bestColonies();
  renderOthers();
  renderGenome();
  updateColonies();
  initRival();
  startHelix();
}

/** Shows the start screen again; with `opts.newSeed` a new planet is rolled. */
export function showStart( opts = {} ) {
  if ( opts.newSeed ) {
    rollSeed();
  }
  requestAnimationFrame( () => {
    drawBoards();
    renderSpecimen();
    startHelix();
  } );
}
