/**
 * Runs: N generations computed at once, then one new board state and a report.
 * Every line of the report comes from logged data: event records, population
 * counts, death causes and gene means. Nothing is guessed.
 */
import { GENE_KEYS, GENE_LABELS, GI, geneObject, describe, role, codon, LOCI } from "./genome.js";
import { TILE_COUNT, toCelsius, ELEV_METRES, DEG, describeArea, NEIGHBOURS, BIOME_LABELS } from "./planet.js";
import { eventsBetween, describePhase, climateAt } from "./climate.js";
import { stepGeneration, refreshMeans, nameSpecies, lineagePopulation, rivalPopulation, hasRival, PLAYER_ROOT, RIVAL_ROOT } from "./world.js";
import { fitScore } from "./ecology.js";
import { upkeepOf } from "./genome.js";
import { geneSpread, selectionSummary } from "./species.js";

export const EXPERIMENTS = [
  { id: "none", label: "None, just watch" },
  { id: "extremes", label: "Can life survive extreme temperature differences?" },
  { id: "amphibious", label: "Can one species adapt to both water and land?" },
  { id: "predators", label: "Can predators evolve without wiping out their prey?" },
  { id: "colonise", label: "Can one species colonise the whole planet?" },
  { id: "iceage", label: "Can your lineage survive an ice age?" },
  { id: "species", label: "How many species can come from one founder?" },
  { id: "rival", label: "Can your lineage outlast the AI rival's?", needsRival: true },
];

function emptyAcc() {
  return {
    events: [],
    births: {},
    deaths: {},
    kills: {},
    lineageTileDeaths: new Map(),
    newSpecies: [],
    extinct: [],
    // per species: selection differential per generation, see logSelection
    selection: {},
  };
}

function rangeOf( st ) {
  const r = st.species.map( () => new Map() );
  for ( const o of st.orgs ) {
    const m = r[ o.sp ];
    m.set( o.tile, ( m.get( o.tile ) || 0 ) + 1 );
  }
  return r;
}

function lineageTiles( st, range ) {
  const s = new Set();
  st.species.forEach( ( sp, i ) => {
    if ( sp.root === PLAYER_ROOT && range[ i ] ) {
      range[ i ].forEach( ( _, t ) => s.add( t ) );
    }
  } );
  return s;
}

function meanTemp( planet ) {
  let s = 0;
  for ( const t of planet.tiles ) {
    s += t.temp;
  }
  return s / planet.tiles.length;
}

/**
 * Runs `n` generations. `onProgress(done, n)` is called now and then.
 * Returns the run report.
 */
export function runGenerations( st, n, onProgress ) {
  const from = st.gen;
  refreshMeans( st );
  const before = {
    pops: st.species.map( ( s ) => s.pop ),
    alive: st.species.map( ( s ) => s.pop > 0 ),
    genes: st.species.map( ( s ) => s.meanGenes.slice() ),
    spread: spreadBySpecies( st ),
    range: rangeOf( st ),
    temp: meanTemp( st.planet ),
    sea: st.planet.seaLevel,
    land: st.planet.tiles.filter( ( t ) => !t.water ).length,
    regions: st.planet.landRegions,
    lineagePop: lineagePopulation( st ),
    rivalPop: rivalPopulation( st ),
    speciesCount: st.species.length,
  };
  const acc = emptyAcc();
  const every = Math.max( 1, Math.floor( n / 20 ) );
  for ( let i = 0; i < n; i++ ) {
    stepGeneration( st, acc );
    if ( onProgress && ( i + 1 ) % every === 0 ) {
      onProgress( i + 1, n );
    }
  }
  refreshMeans( st );

  // the game names the founder after its first run
  const founder = st.species[ 0 ];
  if ( !founder.named && founder.pop > 0 ) {
    nameSpecies( st, founder );
  }
  // and the rival's founder too
  const rival = hasRival( st ) ? st.species[ RIVAL_ROOT ] : null;
  if ( rival && !rival.named && rival.pop > 0 ) {
    nameSpecies( st, rival );
  }
  // death causes per species for this run, kept for the species card
  st.species.forEach( ( sp ) => {
    const causes = acc.deaths[ sp.id ];
    if ( causes ) {
      sp.deathLog.push( { from, to: st.gen, causes: { ...causes } } );
      if ( sp.deathLog.length > 200 ) {
        sp.deathLog.shift();
      }
    }
  } );
  return buildReport( st, before, acc, from );
}

/** Gene spread (standard deviation per gene) of every species, by species id. */
function spreadBySpecies( st ) {
  const groups = st.species.map( () => [] );
  for ( const o of st.orgs ) {
    groups[ o.sp ].push( o );
  }
  return groups.map( ( g ) => geneSpread( g ) );
}

/**
 * Why a gene moved: "selection" when the breeders pushed it the same way, generation after
 * generation (|z| >= 2, same sign as the change); otherwise "drift".
 */
function driverOf( change, total, z ) {
  return Math.abs( z ) >= 2 && Math.sign( total ) === Math.sign( change ) ? "selection" : "drift";
}

function round1( x ) {
  return Math.round( x * 10 ) / 10;
}

function pct( a, b ) {
  if ( !a ) {
    return b ? 100 : 0;
  }
  return Math.round( ( b - a ) / a * 100 );
}

function causeShares( causes ) {
  const total = Object.values( causes || {} ).reduce( ( a, b ) => a + b, 0 );
  if ( !total ) {
    return [];
  }
  return Object.entries( causes )
    .map( ( [ cause, nDead ] ) => ( { cause, share: nDead / total } ) )
    .sort( ( a, b ) => b.share - a.share );
}

function centroid( planet, tiles ) {
  let x = 0;
  let y = 0;
  for ( const i of tiles ) {
    x += planet.tiles[ i ].x;
    y += planet.tiles[ i ].y;
  }
  return [ x / tiles.length, y / tiles.length ];
}

function nearestTile( planet, tiles, [ x, y ] ) {
  let best = tiles[ 0 ];
  let bd = Infinity;
  for ( const i of tiles ) {
    const t = planet.tiles[ i ];
    const d = ( t.x - x ) ** 2 + ( t.y - y ) ** 2;
    if ( d < bd ) {
      bd = d;
      best = i;
    }
  }
  return best;
}

/** Tiles gained grouped into connected clusters, so each move gets its own arrow. */
function clusters( tiles ) {
  const set = new Set( tiles );
  const seen = new Set();
  const out = [];
  for ( const t of tiles ) {
    if ( seen.has( t ) ) {
      continue;
    }
    const stack = [ t ];
    seen.add( t );
    const group = [];
    while ( stack.length ) {
      const i = stack.pop();
      group.push( i );
      for ( const j of NEIGHBOURS[ i ] ) {
        if ( set.has( j ) && !seen.has( j ) ) {
          seen.add( j );
          stack.push( j );
        }
      }
    }
    out.push( group );
  }
  return out;
}

function buildReport( st, before, acc, from ) {
  const planet = st.planet;
  const after = rangeOf( st );
  const nameOf = ( id ) => st.species[ id ].name || st.species[ id ].displayName || "Founder";
  const totalCauses = ( pick ) => {
    const out = {};
    st.species.forEach( ( sp ) => {
      if ( pick( sp ) && acc.deaths[ sp.id ] ) {
        for ( const k in acc.deaths[ sp.id ] ) {
          out[ k ] = ( out[ k ] || 0 ) + acc.deaths[ sp.id ][ k ];
        }
      }
    } );
    return out;
  };

  // climate
  const events = eventsBetween( st.climate, from + 1, st.gen + 1 ).map( ( e ) => {
    const tilesHit = [];
    if ( !e.global ) {
      for ( const t of planet.tiles ) {
        if ( ( t.x - e.cx ) ** 2 + ( t.y - e.cy ) ** 2 < e.radius * e.radius ) {
          tilesHit.push( t.i );
        }
      }
    }
    const c = Math.round( e.cx / planet.cols * 3 );
    const r = Math.round( e.cy / planet.rows * 3 );
    return {
      type: e.type,
      kind: e.kind,
      gen: e.start,
      duration: e.duration,
      ramp: e.ramp,
      dTempC: Math.round( e.dTemp / DEG * 10 ) / 10,
      dMoist: Math.round( e.dMoist * 100 ),
      global: e.global,
      where: e.global ? "global" : describeArea( planet, tilesHit ) || [ "north", "centre", "south" ][ Math.min( 2, r ) ] + "-" + [ "west", "centre", "east" ][ Math.min( 2, c ) ],
      tiles: tilesHit,
    };
  } );
  const landAfter = planet.tiles.filter( ( t ) => !t.water ).length;
  const climate = {
    dTempC: Math.round( ( meanTemp( planet ) - before.temp ) / DEG * 10 ) / 10,
    seaMetres: Math.round( ( planet.seaLevel - before.sea ) * ELEV_METRES ),
    landChange: landAfter - before.land,
    regionsBefore: before.regions,
    regionsAfter: planet.landRegions,
    phase: describePhase( st.climate, st.gen ).short,
    events,
  };

  // your lineage
  const linBefore = lineageTiles( st, before.range );
  const linAfter = lineageTiles( st, after );
  const gained = [ ...linAfter ].filter( ( t ) => !linBefore.has( t ) );
  const lost = [ ...linBefore ].filter( ( t ) => !linAfter.has( t ) );
  const lostCauses = {};
  for ( const t of lost ) {
    const c = acc.lineageTileDeaths.get( t );
    if ( c ) {
      for ( const k in c ) {
        lostCauses[ k ] = ( lostCauses[ k ] || 0 ) + c[ k ];
      }
    }
  }
  const lineageCauses = {};
  st.species.forEach( ( sp ) => {
    if ( sp.root === PLAYER_ROOT && acc.deaths[ sp.id ] ) {
      for ( const k in acc.deaths[ sp.id ] ) {
        lineageCauses[ k ] = ( lineageCauses[ k ] || 0 ) + acc.deaths[ sp.id ][ k ];
      }
    }
  } );
  const predators = {};
  st.species.forEach( ( sp ) => {
    if ( sp.root === PLAYER_ROOT && acc.kills[ sp.id ] ) {
      for ( const k in acc.kills[ sp.id ] ) {
        predators[ k ] = ( predators[ k ] || 0 ) + acc.kills[ sp.id ][ k ];
      }
    }
  } );
  const topPredator = Object.keys( predators ).sort( ( a, b ) => predators[ b ] - predators[ a ] )[ 0 ];
  const lineagePop = lineagePopulation( st );
  const lineage = {
    popBefore: before.lineagePop,
    popAfter: lineagePop,
    change: pct( before.lineagePop, lineagePop ),
    speciesAlive: st.species.filter( ( s ) => s.root === PLAYER_ROOT && s.pop > 0 ).length,
    newSpecies: acc.newSpecies
      .filter( ( n ) => st.species[ n.id ].root === PLAYER_ROOT )
      .map( ( n ) => ( { id: n.id, name: nameOf( n.id ), parent: nameOf( n.parent ), where: n.where, gen: n.gen } ) ),
    extinct: acc.extinct.filter( ( id ) => st.species[ id ].root === PLAYER_ROOT ).map( ( id ) => ( { id, name: nameOf( id ), gen: st.species[ id ].extinctGen, cause: st.species[ id ].extinctCause } ) ),
    gained: { count: gained.length, area: describeArea( planet, gained ) },
    lost: { count: lost.length, area: describeArea( planet, lost ), causes: causeShares( lostCauses ) },
    causes: causeShares( lineageCauses ),
    topPredator: topPredator !== undefined ? { name: nameOf( +topPredator ), kills: predators[ topPredator ] } : null,
    died: lineagePop === 0 && before.lineagePop > 0,
  };

  // the AI rival's lineage, when the game has one
  let rival = null;
  if ( hasRival( st ) ) {
    const rivalPop = rivalPopulation( st );
    rival = {
      popBefore: before.rivalPop,
      popAfter: rivalPop,
      change: pct( before.rivalPop, rivalPop ),
      speciesAlive: st.species.filter( ( s ) => s.isRival && s.pop > 0 ).length,
      newSpecies: acc.newSpecies
        .filter( ( n ) => st.species[ n.id ].isRival )
        .map( ( n ) => ( { id: n.id, name: nameOf( n.id ), parent: nameOf( n.parent ), where: n.where, gen: n.gen } ) ),
      causes: causeShares( totalCauses( ( sp ) => sp.isRival ) ),
      died: rivalPop === 0 && before.rivalPop > 0,
      // the game goes on: only your lineage ends it
      diedFirst: rivalPop === 0 && before.rivalPop > 0 && lineagePop > 0,
    };
  }

  // other species
  const others = [];
  st.species.forEach( ( sp, i ) => {
    if ( sp.root === PLAYER_ROOT || sp.isRival ) {
      return;
    }
    const isNew = i >= before.speciesCount;
    const wasAlive = !isNew && before.alive[ i ];
    if ( !wasAlive && !isNew ) {
      return;
    }
    others.push( {
      id: i,
      name: nameOf( i ),
      popBefore: isNew ? 0 : before.pops[ i ],
      popAfter: sp.pop,
      change: pct( isNew ? 0 : before.pops[ i ], sp.pop ),
      // a meat eater that hasn't arrived yet has no animals but isn't extinct
      extinct: sp.extinctGen !== null,
      extinctGen: sp.extinctGen,
      extinctCause: sp.extinctCause,
      isNew,
      parent: isNew ? nameOf( sp.parent ) : null,
      where: isNew ? sp.bornWhere : null,
      meat: sp.meanGenes[ GI.diet ] > 55,
    } );
  } );
  others.sort( ( a, b ) => ( b.extinct - a.extinct ) || Math.abs( b.change ) - Math.abs( a.change ) );

  // gene changes per species, from mean genes at the start and the end of the run, with the
  // spread before and after and the selection that drove them (see logSelection)
  const changes = [];
  const spreadAfter = spreadBySpecies( st );
  st.species.forEach( ( sp, i ) => {
    if ( !sp.pop ) {
      return;
    }
    const old = i < before.speciesCount;
    const start = old ? before.genes[ i ] : sp.founderGenes;
    const sel = selectionSummary( acc.selection[ i ] );
    const list = GENE_KEYS
      .map( ( k, gi ) => {
        const from = Math.round( start[ gi ] );
        const to = Math.round( sp.meanGenes[ gi ] );
        const c = { key: k, label: GENE_LABELS[ k ], from, to, spreadFrom: old ? round1( before.spread[ i ][ gi ] ) : null, spreadTo: round1( spreadAfter[ i ][ gi ] ) };
        if ( sel ) {
          c.selection = round1( sel.total[ gi ] );
          c.z = round1( sel.z[ gi ] );
          c.driver = driverOf( to - from, sel.total[ gi ], sel.z[ gi ] );
        }
        return c;
      } )
      .filter( ( c ) => Math.abs( c.to - c.from ) >= 3 )
      .sort( ( a, b ) => Math.abs( b.to - b.from ) - Math.abs( a.to - a.from ) )
      .slice( 0, 3 );
    if ( list.length ) {
      changes.push( { id: i, name: nameOf( i ), isPlayer: sp.root === PLAYER_ROOT, isRival: !!sp.isRival, genes: list, words: describe( geneObject( sp.meanGenes ) ) } );
    }
  } );
  changes.sort( ( a, b ) => ( b.isPlayer - a.isPlayer ) || ( Math.abs( b.genes[ 0 ].to - b.genes[ 0 ].from ) - Math.abs( a.genes[ 0 ].to - a.genes[ 0 ].from ) ) );

  // overlays
  const arrows = [];
  // species that migrated: the tiles they reached this run, so the board shows only the latest occupation
  const moved = {};
  st.species.forEach( ( sp, i ) => {
    if ( i >= before.speciesCount || !sp.pop || !before.range[ i ].size ) {
      return;
    }
    const old = [ ...before.range[ i ].keys() ];
    const fresh = [ ...after[ i ].keys() ].filter( ( t ) => !before.range[ i ].has( t ) );
    for ( const grp of clusters( fresh ) ) {
      if ( grp.length < 3 ) {
        continue;
      }
      const c = centroid( planet, grp );
      const fromTile = nearestTile( planet, old, c );
      const toTile = nearestTile( planet, grp, c );
      const dist = Math.hypot( planet.tiles[ fromTile ].x - planet.tiles[ toTile ].x, planet.tiles[ fromTile ].y - planet.tiles[ toTile ].y );
      if ( dist >= 3 ) {
        arrows.push( { from: fromTile, to: toTile, isPlayer: sp.root === PLAYER_ROOT, isRival: !!sp.isRival, sp: i, size: grp.length, dist } );
        moved[ i ] = fresh;
      }
    }
  } );
  arrows.sort( ( a, b ) => ( b.isPlayer - a.isPlayer ) || ( b.size * b.dist - a.size * a.dist ) );

  return {
    from,
    to: st.gen,
    climate,
    lineage,
    rival,
    others,
    changes: changes.slice( 0, 8 ),
    overlays: {
      prevRange: [ ...linBefore ],
      eventTiles: [ ...new Set( events.flatMap( ( e ) => e.global ? [] : e.tiles ) ) ],
      arrows: arrows.slice( 0, 8 ),
      moved,
    },
  };
}

// ---------- the view the UI draws ----------

function sharesOver( sp, fromGen, toGen ) {
  const c = {};
  for ( const d of sp.deathLog ) {
    if ( d.to > fromGen && d.from < toGen ) {
      for ( const k in d.causes ) {
        c[ k ] = ( c[ k ] || 0 ) + d.causes[ k ];
      }
    }
  }
  return causeShares( c );
}

function codons( loci ) {
  return GENE_KEYS.map( ( k, gi ) => codon( loci.slice( gi * LOCI, gi * LOCI + LOCI ), gi ) );
}

function speciesView( st, sp ) {
  const genes = geneObject( sp.meanGenes );
  const end = sp.extinctGen ?? st.gen;
  const recentFrom = end - 200;
  return {
    id: sp.id,
    name: sp.name || sp.displayName || "Founder",
    named: sp.named,
    isPlayer: sp.root === PLAYER_ROOT,
    isRival: !!sp.isRival,
    parent: sp.parent,
    root: sp.root,
    color: sp.color,
    pop: sp.pop,
    peak: sp.peak,
    bornGen: sp.bornGen,
    bornWhere: sp.bornWhere,
    extinctGen: sp.extinctGen,
    extinctCause: sp.extinctCause,
    // meat eaters that haven't moved in yet: the generation they will
    arrives: sp.arrives > st.gen ? sp.arrives : null,
    genes,
    founderGenes: geneObject( sp.founderGenes ),
    loci: sp.meanLoci.slice(),
    founderLoci: sp.founderLoci.slice(),
    codons: codons( sp.meanLoci ),
    founderCodons: codons( sp.founderLoci ),
    role: role( genes ),
    words: describe( genes ),
    depth: Math.round( sp.depth ),
    history: sp.history.slice(),
    causesRecent: sharesOver( sp, recentFrom, end + 1 ),
    causesEarlier: sharesOver( sp, recentFrom - 200, recentFrom + 1 ),
  };
}

/** Everything the board, list, tree and cards need, without the organisms. */
export function buildView( st, prevView ) {
  const planet = st.planet;
  const tiles = planet.tiles.map( ( t ) => ( {
    biome: t.biome,
    temp: t.temp,
    moist: t.moist,
    water: t.water,
    depth: t.depth,
    alt: t.alt,
    vegCap: t.vegCap,
    island: t.island,
    season: t.season,
  } ) );
  const counts = Array.from( { length: TILE_COUNT }, () => new Map() );
  for ( const o of st.orgs ) {
    counts[ o.tile ].set( o.sp, ( counts[ o.tile ].get( o.sp ) || 0 ) + 1 );
  }
  const pieces = counts.map( ( m ) => [ ...m.entries() ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ) );
  const lineageCount = pieces.map( ( ps ) => ps.reduce( ( a, [ sp, n ] ) => a + ( st.species[ sp ].root === PLAYER_ROOT ? n : 0 ), 0 ) );
  const prevPop = prevView ? Object.fromEntries( prevView.species.map( ( s ) => [ s.id, s.pop ] ) ) : {};
  const species = st.species.map( ( sp ) => {
    const v = speciesView( st, sp );
    v.prevPop = prevPop[ sp.id ] ?? sp.pop;
    return v;
  } );
  const lineagePop = lineagePopulation( st );
  const lineageSpecies = st.species.filter( ( s ) => s.root === PLAYER_ROOT );
  const cl = climateAt( st.climate, st.gen );
  return {
    gen: st.gen,
    seed: st.settings.seed,
    seaLevel: planet.seaLevel,
    tiles,
    pieces,
    lineageCount,
    species,
    climate: { ...describePhase( st.climate, st.gen ), ice: cl.ice, meanTempC: Math.round( toCelsius( meanTemp( planet ) ) * 10 ) / 10 },
    lineage: {
      pop: lineagePop,
      peak: st.lineagePeak,
      alive: lineageSpecies.filter( ( s ) => s.pop > 0 ).length,
      produced: lineageSpecies.length - 1,
      extinct: lineagePop === 0,
      extinctGen: lineagePop === 0 ? Math.max( ...lineageSpecies.map( ( s ) => s.extinctGen ?? 0 ) ) : null,
      finalCause: lineagePop === 0 ? finalCause( lineageSpecies ) : null,
    },
    rival: hasRival( st ) ? rivalView( st ) : null,
    experiment: experimentStatus( st, pieces ),
  };
}

/** The rival's lineage as a whole: what the end screen compares and what the rival remembers. */
function rivalView( st ) {
  const list = st.species.filter( ( s ) => s.isRival );
  const pop = rivalPopulation( st );
  const all = {};
  for ( const sp of list ) {
    for ( const d of sp.deathLog ) {
      for ( const k in d.causes ) {
        all[ k ] = ( all[ k ] || 0 ) + d.causes[ k ];
      }
    }
  }
  return {
    pop,
    peak: st.rivalPeak || 0,
    alive: list.filter( ( s ) => s.pop > 0 ).length,
    produced: list.length - 1,
    extinct: pop === 0,
    extinctGen: pop === 0 ? Math.max( ...list.map( ( s ) => s.extinctGen ?? 0 ) ) : null,
    finalCause: pop === 0 ? finalCause( list ) : null,
    // old age takes most of any population; the rival learns more from the rest
    causes: causeShares( all ).filter( ( c ) => c.cause !== "old age" ).slice( 0, 3 ),
  };
}

function finalCause( list ) {
  const last = list.slice().sort( ( a, b ) => ( b.extinctGen ?? 0 ) - ( a.extinctGen ?? 0 ) )[ 0 ];
  const log = last.deathLog[ last.deathLog.length - 1 ];
  // old age takes the last few of any dying population; name what caused the decline instead
  const shares = causeShares( log ? log.causes : {} ).filter( ( c ) => c.cause !== "old age" || c.share > 0.8 );
  return shares[ 0 ] ? shares[ 0 ].cause : last.extinctCause;
}

/** What the chosen experiment tracks, as a short metric for the header. */
function experimentStatus( st, pieces ) {
  const id = st.settings.experiment || "none";
  const exp = EXPERIMENTS.find( ( e ) => e.id === id ) || EXPERIMENTS[ 0 ];
  const planet = st.planet;
  let metric = "";
  if ( id === "colonise" ) {
    const land = planet.tiles.filter( ( t ) => !t.water ).length;
    const per = new Map();
    pieces.forEach( ( ps, i ) => {
      if ( !planet.tiles[ i ].water ) {
        for ( const [ sp ] of ps ) {
          per.set( sp, ( per.get( sp ) || 0 ) + 1 );
        }
      }
    } );
    let best = null;
    per.forEach( ( n, sp ) => {
      if ( !best || n > best.n ) {
        best = { n, sp };
      }
    } );
    metric = best ? `${ Math.round( best.n / land * 100 ) }% of land (${ st.species[ best.sp ].name || "Founder" })` : "no life";
  } else if ( id === "amphibious" ) {
    let best = 0;
    let who = "";
    st.species.forEach( ( sp ) => {
      if ( !sp.pop ) {
        return;
      }
      let w = 0;
      for ( const o of st.orgs ) {
        if ( o.sp === sp.id && planet.tiles[ o.tile ].water ) {
          w++;
        }
      }
      const both = Math.min( w, sp.pop - w ) / sp.pop;
      if ( both > best ) {
        best = both;
        who = sp.name || "Founder";
      }
    } );
    metric = best > 0 ? `${ who }: ${ Math.round( best * 200 ) }% balanced` : "no species on both";
  } else if ( id === "predators" ) {
    const meat = st.species.filter( ( s ) => s.pop && s.meanGenes[ GI.diet ] > 55 ).length;
    const plants = st.species.filter( ( s ) => s.pop && s.meanGenes[ GI.diet ] <= 55 ).length;
    metric = `${ meat } meat eater${ meat === 1 ? "" : "s" }, ${ plants } plant eater${ plants === 1 ? "" : "s" }`;
  } else if ( id === "extremes" ) {
    const temps = [];
    pieces.forEach( ( ps, i ) => {
      if ( ps.some( ( [ sp ] ) => st.species[ sp ].root === PLAYER_ROOT ) ) {
        temps.push( toCelsius( planet.tiles[ i ].temp ) );
      }
    } );
    metric = temps.length ? `lineage spans ${ Math.round( Math.min( ...temps ) ) } to ${ Math.round( Math.max( ...temps ) ) } °C` : "lineage gone";
  } else if ( id === "iceage" ) {
    const ice = climateAt( st.climate, st.gen ).ice;
    metric = `ice ${ Math.round( ice * 100 ) }%, lineage ${ lineagePopulation( st ) ? "alive" : "gone" }`;
  } else if ( id === "species" ) {
    const n = st.species.filter( ( s ) => s.root === PLAYER_ROOT ).length - 1;
    metric = `${ n } species from the founder`;
  } else if ( id === "rival" ) {
    if ( !hasRival( st ) ) {
      metric = "no rival this game";
    } else {
      const mine = lineagePopulation( st );
      const theirs = rivalPopulation( st );
      const gone = ( root ) => Math.max( ...st.species.filter( ( s ) => s.root === root ).map( ( s ) => s.extinctGen ?? 0 ) );
      if ( mine && !theirs ) {
        metric = `you outlasted it (rival gone at gen ${ gone( RIVAL_ROOT ) })`;
      } else if ( !mine && theirs ) {
        metric = `the rival outlasted you`;
      } else if ( !mine && !theirs ) {
        const a = gone( PLAYER_ROOT );
        const b = gone( RIVAL_ROOT );
        metric = a === b ? "both gone in the same generation" : a > b ? "both gone, you lasted longer" : "both gone, the rival lasted longer";
      } else {
        metric = `you ${ mine } · rival ${ theirs }`;
      }
    }
  }
  return { id, label: exp.label, metric };
}

/** Fit score per tile for a genome, for the start screen's Fit layer. */
export function fitMap( planet, nearWater, genesObj ) {
  const g = Float32Array.from( GENE_KEYS, ( k ) => genesObj[ k ] );
  const up = upkeepOf( g );
  return planet.tiles.map( ( t ) => fitScore( g, t, nearWater[ t.i ], up ) );
}

export { BIOME_LABELS };
