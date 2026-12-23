/**
 * SimHost owns one world and its history. It runs in a Web Worker in the browser
 * and directly in Node for headless runs. A snapshot is saved after each run, so
 * you can look at any earlier run and branch from it.
 */
import { Rng } from "./rng.js";
import { GENE_COUNT, GENOME_LENGTH, expressInto, upkeepOf } from "./genome.js";
import { needOf } from "./ecology.js";
import { applyClimate } from "./planet.js";
import { climateAt, cloneClimate } from "./climate.js";
import { createWorld } from "./world.js";
import { runGenerations, buildView } from "./run.js";
import { nearWaterMask } from "./species.js";

/** Full snapshots kept for branching; older runs keep only their view and report. */
const FULL_SNAPSHOTS = 40;

function cloneSpecies( sp ) {
  return {
    ...sp,
    founderGenes: sp.founderGenes.slice(),
    founderLoci: sp.founderLoci.slice(),
    meanGenes: sp.meanGenes.slice(),
    meanLoci: sp.meanLoci.slice(),
    history: sp.history.map( ( h ) => h.slice() ),
    deathLog: sp.deathLog.map( ( d ) => ( { ...d, causes: { ...d.causes } } ) ),
  };
}

/** Compact copy of the organisms: genomes in one byte array, the rest in one float array. */
function packOrgs( orgs ) {
  const genomes = new Uint8Array( orgs.length * GENOME_LENGTH );
  const meta = new Float64Array( orgs.length * 7 );
  orgs.forEach( ( o, i ) => {
    genomes.set( o.genome, i * GENOME_LENGTH );
    const m = i * 7;
    meta[ m ] = o.id;
    meta[ m + 1 ] = o.sp;
    meta[ m + 2 ] = o.age;
    meta[ m + 3 ] = o.energy;
    meta[ m + 4 ] = o.female ? 1 : 0;
    meta[ m + 5 ] = o.tile;
    meta[ m + 6 ] = o.depth;
  } );
  return { genomes, meta, n: orgs.length };
}

function unpackOrgs( p ) {
  const orgs = [];
  for ( let i = 0; i < p.n; i++ ) {
    const genome = p.genomes.slice( i * GENOME_LENGTH, ( i + 1 ) * GENOME_LENGTH );
    const g = new Float32Array( GENE_COUNT );
    expressInto( genome, g );
    const up = upkeepOf( g );
    const m = i * 7;
    orgs.push( {
      id: p.meta[ m ],
      sp: p.meta[ m + 1 ],
      genome,
      g,
      up,
      need: needOf( g, up ),
      age: p.meta[ m + 2 ],
      energy: p.meta[ m + 3 ],
      female: p.meta[ m + 4 ] === 1,
      tile: p.meta[ m + 5 ],
      depth: p.meta[ m + 6 ],
      dead: null,
      killer: -1,
    } );
  }
  return orgs;
}

function snapshot( st ) {
  return {
    gen: st.gen,
    orgs: packOrgs( st.orgs ),
    species: st.species.map( cloneSpecies ),
    climate: cloneClimate( st.climate ),
    rng: st.rng.state,
    veg: st.veg.slice(),
    nextOrgId: st.nextOrgId,
    lineagePeak: st.lineagePeak,
    rivalPeak: st.rivalPeak,
  };
}

function restore( st, snap ) {
  st.gen = snap.gen;
  st.orgs = unpackOrgs( snap.orgs );
  st.species = snap.species.map( cloneSpecies );
  st.climate = cloneClimate( snap.climate );
  st.rng = new Rng( snap.rng );
  st.veg = snap.veg.slice();
  st.nextOrgId = snap.nextOrgId;
  st.lineagePeak = snap.lineagePeak;
  st.rivalPeak = snap.rivalPeak;
  applyClimate( st.planet, climateAt( st.climate, st.gen ) );
  st.nearWater = nearWaterMask( st.planet );
}

export class SimHost {
  init( settings ) {
    this.st = createWorld( settings );
    const view = buildView( this.st, null );
    this.history = [ { gen: 0, view, report: null, snap: snapshot( this.st ) } ];
    this.current = 0;
    return { view, index: 0, history: this.historyList() };
  }

  historyList() {
    return this.history.map( ( h ) => ( { gen: h.gen, canBranch: !!h.snap } ) );
  }

  /** Runs n generations from the latest snapshot. */
  run( n, onProgress ) {
    if ( this.current !== this.history.length - 1 ) {
      this.branch( this.current );
    }
    const prev = this.history[ this.history.length - 1 ].view;
    const report = runGenerations( this.st, n, onProgress );
    const view = buildView( this.st, prev );
    this.history.push( { gen: this.st.gen, view, report, snap: snapshot( this.st ) } );
    const full = this.history.filter( ( h ) => h.snap );
    if ( full.length > FULL_SNAPSHOTS ) {
      full[ 0 ].snap = null;
    }
    this.current = this.history.length - 1;
    return { view, report, index: this.current, history: this.historyList() };
  }

  /** The stored view and report of an earlier run. Doesn't change the world. */
  viewAt( index ) {
    const h = this.history[ index ];
    this.current = index;
    return { view: h.view, report: h.report, index, history: this.historyList() };
  }

  /** Makes an earlier snapshot the present: later runs are dropped. */
  branch( index ) {
    const h = this.history[ index ];
    if ( !h.snap ) {
      throw new Error( `No full snapshot kept for gen ${ h.gen }` );
    }
    restore( this.st, h.snap );
    this.history = this.history.slice( 0, index + 1 );
    this.current = index;
    return { view: h.view, report: h.report, index, history: this.historyList() };
  }
}
