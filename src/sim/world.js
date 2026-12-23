/**
 * The world state and one generation of life.
 *
 * Cycle per generation (docs/genesis-idea.md section 6):
 * 1. Environment: climate cycles and events update the tile fields.
 * 2. Food and energy: plants regrow, meat eaters hunt, plant eaters share the plants,
 *    everyone pays upkeep.
 * 3. Survival: independent checks per organism, the cause of every death is logged.
 * 4. Movement: organisms in crowded or bad tiles move to a better neighbour.
 * 5. Reproduction: a mate of the same species nearby, chromosome-level inheritance.
 * 6. Mutation: newborn genomes only.
 */
import { Rng, mixSeed, clamp } from "./rng.js";
import {
  GENE_COUNT, GI, genomeFrom, diversify, expressInto, recombine, mutate, mutationRate, upkeepOf, geneDistance, geneObject,
} from "./genome.js";
import { makePlanet, applyClimate, NEIGHBOURS, TILE_COUNT, describeArea } from "./planet.js";
import { makeClimate, climateStep, climateAt } from "./climate.js";
import {
  TILE_CAPACITY, FOOD_PER_VEG, habitatRisks, needOf, plantAccess, canopyReach, groundReach, dietShares, oldAgeRisk, huntChance, fitScore, canLiveOn, lifespan,
} from "./ecology.js";
import {
  MATE_DISTANCE, makeSpecies, rollOthers, nearWaterMask, findSplits, meanGenes, meanLoci, traitName, speciesColor, logSelection,
} from "./species.js";

const SPECIATION_EVERY = 10;
/** Organisms eat up to this multiple of their upkeep when food allows, and store the rest. */
const APPETITE = 1.6;
const HISTORY_EVERY = 5;

/** How much better (in move score) a neighbour must look before an animal leaves its tile. */
const MOVE_MARGIN = 0.05;
/** Energy per step moved, as a share of one generation's food need. */
const MOVE_COST = 0.03;

/** Chance a fed, mature female with a mate breeds this generation, before crowding and age. */
const BREED_CHANCE = 0.75;

/** Crowding from which breeding slows: 6 of the tile's 10 places taken. */
const CROWD_FROM = TILE_CAPACITY * 0.6;

/**
 * Crowding lowers breeding before the tile is full: full chance up to CROWD_FROM, then down
 * to 35% on a full tile. Growth slows before the hard cap has to kill anyone.
 */
export function crowdFertility( count ) {
  return count <= CROWD_FROM ? 1 : clamp( 1 - ( count - CROWD_FROM ) / ( TILE_CAPACITY - CROWD_FROM ) * 0.65, 0.35, 1 );
}

/** Hunters within a territory (a tile and the six next to it) from which they breed less. */
const TERRITORY_FROM = 5;

/**
 * Hunters are territorial: they crowd each other out long before they run out of prey. Full
 * chance up to TERRITORY_FROM hunters within one tile of her, then down to 30% at 12.
 * Without this a hunter population overshoots, eats its prey and starves to the last animal.
 */
function territoryFertility( pack, ti ) {
  let n = pack.hunters[ ti ];
  for ( const j of NEIGHBOURS[ ti ] ) {
    n += pack.hunters[ j ];
  }
  return n <= TERRITORY_FROM ? 1 : clamp( 1 - ( n - TERRITORY_FROM ) / 7 * 0.7, 0.3, 1 );
}

/** Full fertility until 70% of the lifespan, then down to 50% at the end of it. */
export function ageFertility( g, age ) {
  const span = lifespan( g );
  const prime = span * 0.7;
  return age <= prime ? 1 : clamp( 1 - ( age - prime ) / ( span - prime ) * 0.5, 0.5, 1 );
}

export const PLAYER_ROOT = 0;
/** The AI rival's founder, when the game has one, is always species 1. */
export const RIVAL_ROOT = 1;

/** A newborn or founder organism. */
function makeOrg( st, sp, genome, tile, energy, depth ) {
  const g = new Float32Array( GENE_COUNT );
  expressInto( genome, g );
  const up = upkeepOf( g );
  return {
    id: st.nextOrgId++,
    sp,
    genome,
    g,
    need: needOf( g, up ),
    up,
    age: 0,
    energy,
    female: st.rng.next() < 0.5,
    tile,
    depth,
    dead: null,
    killer: -1,
  };
}

/**
 * A founder gets a random age up to 60% of its lifespan, like any living population. If all
 * founders were newborns they would all die of old age in the same generation, and a small
 * founding group (most often the meat eaters) would not survive that.
 */
function withFounderAge( o, rng ) {
  o.age = Math.floor( rng.next() * lifespan( o.g ) * 0.6 );
  return o;
}

/**
 * Builds a new world from setup settings:
 *   seed, planet {temp, moisture, sea, relief, vegetation, seasons, radiation},
 *   climate {preset, tempo}, founderLoci {key: [4 loci]}, diversity,
 *   othersN, othersSeed, colonies [tile indices], experiment,
 *   rival (optional) {genes, diversity, colonies}: a genome designed by the AI rival at setup.
 *   The simulation treats it like any species; it only keeps its lineage apart for the report.
 */
export function createWorld( settings ) {
  const planet = makePlanet( { seed: settings.seed, ...settings.planet } );
  const climate = makeClimate( { seed: settings.seed, preset: settings.climate.preset, tempo: settings.climate.tempo } );
  climateStep( climate, 0 );
  applyClimate( planet, climateAt( climate, 0 ) );

  const st = {
    settings,
    planet,
    climate,
    rng: new Rng( mixSeed( settings.seed, settings.othersSeed, 1 ) ),
    gen: 0,
    nextOrgId: 1,
    orgs: [],
    species: [],
    veg: new Float32Array( TILE_COUNT ),
    nearWater: nearWaterMask( planet ),
    lineagePeak: 0,
    rivalPeak: 0,
    mutRate: mutationRate( settings.planet.radiation ),
  };
  planet.tiles.forEach( ( t ) => {
    st.veg[ t.i ] = t.vegCap * FOOD_PER_VEG;
  } );

  // your founder
  const founder = genomeFrom( settings.founderLoci );
  const fg = new Float32Array( GENE_COUNT );
  expressInto( founder, fg );
  st.species.push( makeSpecies( {
    id: 0, name: null, root: PLAYER_ROOT, isPlayer: true, color: speciesColor( true, false, 0 ), bornGen: 0, genes: fg, loci: founder,
  } ) );
  st.species[ 0 ].displayName = "Founder";
  for ( const tile of settings.colonies ) {
    for ( let k = 0; k < 8; k++ ) {
      const genome = diversify( founder, settings.diversity, st.rng );
      st.orgs.push( withFounderAge( makeOrg( st, 0, genome, tile, 0.8, 0 ), st.rng ) );
    }
  }

  // the AI rival's founder: placed by Fit, like Scatter, away from your colonies
  if ( settings.rival ) {
    const r = settings.rival;
    const genome = genomeFrom( r.loci || r.genes );
    const g = new Float32Array( GENE_COUNT );
    expressInto( genome, g );
    const sp = makeSpecies( {
      id: RIVAL_ROOT, name: null, root: RIVAL_ROOT, isPlayer: false, isRival: true, color: speciesColor( false, false, 0, true ), bornGen: 0, genes: g, loci: genome,
    } );
    sp.displayName = "Rival";
    st.species.push( sp );
    for ( const tile of placeColonies( st, g, null, settings.colonies, r.colonies || 3 ) ) {
      for ( let k = 0; k < 8; k++ ) {
        st.orgs.push( withFounderAge( makeOrg( st, RIVAL_ROOT, diversify( genome, r.diversity ?? 50, st.rng ), tile, 0.8, 0 ), st.rng ) );
      }
    }
  }

  // the random species
  const others = rollOthers( planet, settings.othersN, settings.othersSeed );
  const founderHunts = isHunter( fg );
  // plant eaters settle now; meat eaters arrive later (see arrive)
  others.slice().sort( ( a, b ) => a.meat - b.meat ).forEach( ( o ) => {
    const id = st.species.length;
    const genome = genomeFrom( o.genes );
    const g = new Float32Array( GENE_COUNT );
    expressInto( genome, g );
    const sp = makeSpecies( { id, name: o.name, root: id, isPlayer: false, color: o.color, bornGen: 0, genes: g, loci: genome } );
    sp.letter = o.letter;
    st.species.push( sp );
    if ( o.meat ) {
      sp.arrives = HUNTERS_ARRIVE;
      return;
    }
    // a plant-eating founder gets room of its own; a meat-eating one needs prey within reach
    const near = founderHunts ? settings.colonies : null;
    for ( const tile of placeColonies( st, g, near, founderHunts ? [] : settings.colonies ) ) {
      for ( let k = 0; k < 8; k++ ) {
        st.orgs.push( withFounderAge( makeOrg( st, id, diversify( genome, 40, st.rng ), tile, 0.8, 0 ), st.rng ) );
      }
    }
  } );

  updateSpeciesStats( st );
  // a species' first sequence is the rounded mean of its founders, like every later one
  const groups = st.species.map( () => [] );
  st.orgs.forEach( ( o ) => groups[ o.sp ].push( o ) );
  st.species.forEach( ( sp, i ) => {
    if ( groups[ i ].length ) {
      sp.founderGenes = meanGenes( groups[ i ] );
      sp.founderLoci = meanLoci( groups[ i ] );
      sp.meanGenes = sp.founderGenes.slice();
      sp.meanLoci = sp.founderLoci.slice();
    }
    sp.history.push( [ 0, sp.pop ] );
  } );
  return st;
}

/** Generation at which the random meat eaters arrive, once their prey has settled and grown. */
export const HUNTERS_ARRIVE = 10;
/** Meat eaters per colony when they arrive: a few hunters among many plant eaters. */
const HUNTERS_PER_COLONY = 5;

/**
 * The random meat eaters move in: HUNTERS_PER_COLONY animals in each of three colonies, near the
 * densest plant eaters, away from your colonies. If every meat eater started beside a fresh
 * grazer colony, nearly as many as their prey, they would eat it in a few generations and starve.
 */
function arrive( st ) {
  const waiting = st.species.filter( ( sp ) => sp.arrives === st.gen );
  if ( !waiting.length ) {
    return;
  }
  // plant eaters within reach of each tile, and the tiles where they are thickest
  const grazers = new Int16Array( TILE_COUNT );
  for ( const o of st.orgs ) {
    if ( !isHunter( o.g ) ) {
      grazers[ o.tile ]++;
    }
  }
  const reach = Array.from( grazers, ( n, ti ) => n + NEIGHBOURS[ ti ].reduce( ( a, j ) => a + grazers[ j ], 0 ) );
  const dense = reach.map( ( n, ti ) => [ n, ti ] ).filter( ( x ) => x[ 0 ] > 0 ).sort( ( a, b ) => b[ 0 ] - a[ 0 ] ).slice( 0, 40 ).map( ( x ) => x[ 1 ] );
  for ( const sp of waiting ) {
    const genome = Uint8Array.from( sp.founderLoci );
    const g = new Float32Array( GENE_COUNT );
    expressInto( genome, g );
    for ( const tile of placeColonies( st, g, dense, st.settings.colonies ) ) {
      for ( let k = 0; k < HUNTERS_PER_COLONY; k++ ) {
        st.orgs.push( withFounderAge( makeOrg( st, sp.id, diversify( genome, 40, st.rng ), tile, 0.8, 0 ), st.rng ) );
      }
    }
  }
}

/** Colony tiles (three by default): good fit, apart from each other, hunters near grazers. */
function placeColonies( st, g, preyTiles, avoid, count = 3 ) {
  const up = upkeepOf( g );
  const tiles = st.planet.tiles;
  const scored = tiles
    .filter( ( t ) => canLiveOn( g, t ) )
    .map( ( t ) => {
      let f = fitScore( g, t, st.nearWater[ t.i ], up );
      // your founder gets a little room of its own at the start
      if ( avoid.some( ( a ) => Math.hypot( tiles[ a ].x - t.x, tiles[ a ].y - t.y ) < 4.5 ) ) {
        f *= 0.05;
      }
      if ( preyTiles && preyTiles.length ) {
        const close = preyTiles.some( ( p ) => Math.hypot( tiles[ p ].x - t.x, tiles[ p ].y - t.y ) < 2.6 );
        f = close ? 0.3 + f : f * 0.05;
      }
      return { i: t.i, f: f * ( 0.7 + st.rng.next() * 0.6 ) };
    } )
    .sort( ( a, b ) => b.f - a.f );
  const out = [];
  for ( const s of scored ) {
    if ( out.length >= count ) {
      break;
    }
    const t = st.planet.tiles[ s.i ];
    if ( out.every( ( o ) => Math.hypot( st.planet.tiles[ o ].x - t.x, st.planet.tiles[ o ].y - t.y ) > 4 ) ) {
      out.push( s.i );
    }
  }
  return out;
}

export function isLineage( st, spId ) {
  return st.species[ spId ].root === PLAYER_ROOT;
}

export function hasRival( st ) {
  return !!st.settings.rival;
}

export function isRivalLineage( st, spId ) {
  return !!st.species[ spId ].isRival;
}

function updateSpeciesStats( st ) {
  const counts = new Int32Array( st.species.length );
  const depth = new Float64Array( st.species.length );
  for ( const o of st.orgs ) {
    counts[ o.sp ]++;
    depth[ o.sp ] += o.depth;
  }
  let lineage = 0;
  let rival = 0;
  st.species.forEach( ( sp, i ) => {
    sp.pop = counts[ i ];
    sp.peak = Math.max( sp.peak, sp.pop );
    sp.depth = counts[ i ] ? depth[ i ] / counts[ i ] : sp.depth;
    if ( sp.root === PLAYER_ROOT ) {
      lineage += sp.pop;
    } else if ( sp.isRival ) {
      rival += sp.pop;
    }
  } );
  st.lineagePeak = Math.max( st.lineagePeak, lineage );
  st.rivalPeak = Math.max( st.rivalPeak || 0, rival );
  return lineage;
}

/**
 * Mean genes per species at the start of a generation's survival checks: the dead of this
 * generation still count. Used for movement choices and as the baseline for selection.
 */
function speciesMeans( st ) {
  const sums = st.species.map( () => new Float64Array( GENE_COUNT + 1 ) );
  for ( const o of st.orgs ) {
    const s = sums[ o.sp ];
    for ( let i = 0; i < GENE_COUNT; i++ ) {
      s[ i ] += o.g[ i ];
    }
    s[ GENE_COUNT ]++;
  }
  return sums.map( ( s ) => {
    const n = Math.max( 1, s[ GENE_COUNT ] );
    return Float32Array.from( { length: GENE_COUNT }, ( _, i ) => s[ i ] / n );
  } );
}

/**
 * Advances the world one generation. `acc` collects what the run report needs:
 * deaths by species and cause, lineage deaths by tile, births, new species, extinctions.
 */
export function stepGeneration( st, acc ) {
  const rng = st.rng;
  const planet = st.planet;
  const tiles = planet.tiles;
  st.gen++;
  const gen = st.gen;

  // 1. environment
  const started = climateStep( st.climate, gen );
  if ( started.length && acc ) {
    acc.events.push( ...started );
  }
  applyClimate( planet, climateAt( st.climate, gen ) );
  st.nearWater = nearWaterMask( planet );
  arrive( st );

  // plants regrow toward the tile's capacity
  for ( const t of tiles ) {
    const cap = t.vegCap * FOOD_PER_VEG;
    const v = st.veg[ t.i ] + ( cap - st.veg[ t.i ] ) * 0.6 + cap * 0.05;
    st.veg[ t.i ] = v > cap ? cap : v;
  }

  const byTile = buildTileLists( st );
  const orgs = st.orgs;

  // 2a. predation: meat eaters hunt organisms of other species on their tile and next to it
  const intake = new Float32Array( orgs.length );
  const order = rng.shuffle( orgs.map( ( _, i ) => i ) );
  for ( const oi of order ) {
    const p = orgs[ oi ];
    const { meat } = dietShares( p.g );
    if ( meat <= HUNTS_FROM || p.dead ) {
      continue;
    }
    // a fed hunter doesn't hunt: energy in store (in generations of need) counts against its
    // appetite, so a full one skips a generation instead of killing for meat it can't keep
    const hunger = p.need * ( meat * APPETITE - Math.max( 0, p.energy - 0.3 ) );
    const attempts = 3 + Math.floor( p.g[ GI.senses ] / 25 );
    let got = 0;
    for ( let a = 0; a < attempts && got < hunger; a++ ) {
      const hunt = findPrey( st, p, byTile );
      if ( !hunt ) {
        break;
      }
      const prey = hunt.prey;
      if ( rng.next() < hunt.chance ) {
        prey.dead = "predation";
        prey.killer = p.sp;
        got += 1.2 + prey.g[ GI.size ] / 100 * 2.5;
      }
    }
    intake[ oi ] += got * meat;
  }

  // 2b. plant food, shared on each tile by reach-weighted claims
  for ( let ti = 0; ti < TILE_COUNT; ti++ ) {
    const here = byTile[ ti ];
    if ( !here.length ) {
      continue;
    }
    const t = tiles[ ti ];
    // two pools per tile: the canopy only climbers reach, and the ground (or water plants)
    // everyone shares. A species pushed off the ground can live from the canopy.
    const n = here.length;
    const claim = new Float32Array( n );
    const climbR = new Float32Array( n );
    const groundR = new Float32Array( n );
    let canopyDemand = 0;
    for ( let k = 0; k < n; k++ ) {
      const o = orgs[ here[ k ] ];
      if ( o.dead ) {
        continue;
      }
      const { plant } = dietShares( o.g );
      claim[ k ] = o.need * plant * APPETITE;
      // active foragers cover more ground: a slow metabolism is cheap but sluggish
      const activity = 0.7 + o.g[ GI.metab ] / 100 * 0.5;
      climbR[ k ] = canopyReach( o.g ) * activity;
      // a canopy specialist is a clumsier ground forager
      groundR[ k ] = groundReach( o.g, t ) * activity * ( 1 - canopyReach( o.g ) * 0.45 );
      canopyDemand += claim[ k ] * climbR[ k ];
    }
    const food = st.veg[ ti ];
    let canopy = food * t.canopy;
    let ground = food - canopy;
    if ( canopyDemand > 0 && canopy > 0 ) {
      const f = Math.min( 1, canopy / canopyDemand );
      for ( let k = 0; k < n; k++ ) {
        if ( claim[ k ] > 0 && climbR[ k ] > 0 ) {
          const got = Math.min( claim[ k ], claim[ k ] * climbR[ k ] * f );
          intake[ here[ k ] ] += got;
          claim[ k ] -= got;
          canopy -= got;
        }
      }
    }
    // species prefer slightly different plants: the ground pool is split between species by
    // the square root of their demand, so a rare species finds a little more per head than a
    // common one. Within a species, the better foragers get more.
    const spDemand = new Map();
    for ( let k = 0; k < n; k++ ) {
      if ( claim[ k ] > 0 ) {
        const sp = orgs[ here[ k ] ].sp;
        spDemand.set( sp, ( spDemand.get( sp ) || 0 ) + claim[ k ] );
      }
    }
    if ( spDemand.size && ground > 0 ) {
      let rootSum = 0;
      spDemand.forEach( ( d ) => {
        rootSum += Math.sqrt( d );
      } );
      const share = new Map();
      spDemand.forEach( ( d, sp ) => {
        share.set( sp, ground * Math.sqrt( d ) / rootSum );
      } );
      for ( let k = 0; k < n; k++ ) {
        if ( claim[ k ] > 0 ) {
          const sp = orgs[ here[ k ] ].sp;
          const got = claim[ k ] * Math.min( 1, share.get( sp ) * groundR[ k ] / spDemand.get( sp ) );
          intake[ here[ k ] ] += got;
          ground -= got;
        }
      }
    }
    st.veg[ ti ] = Math.max( 0, canopy ) + Math.max( 0, ground );
  }

  // 3. survival checks
  const risks = new Float64Array( 10 );
  for ( let oi = 0; oi < orgs.length; oi++ ) {
    const o = orgs[ oi ];
    if ( o.dead ) {
      continue;
    }
    const t = tiles[ o.tile ];
    const maxE = 0.6 + o.g[ GI.fat ] / 100 * 1.8;
    o.energy = Math.min( maxE, o.energy + ( intake[ oi ] - o.need ) / o.need );
    const starve = o.energy < 0 ? Math.min( 0.95, Math.pow( -o.energy, 1.5 ) * 0.9 ) : 0;
    const h = habitatRisks( o.g, t, st.nearWater[ o.tile ] );
    risks[ 0 ] = starve;
    risks[ 1 ] = h.cold;
    risks[ 2 ] = h.heat;
    risks[ 3 ] = h.thirst;
    risks[ 4 ] = h.drowning;
    risks[ 5 ] = h[ "thin air" ];
    risks[ 6 ] = h.terrain;
    risks[ 7 ] = h.suffocation;
    risks[ 8 ] = oldAgeRisk( o.g, o.age );
    let live = 1;
    let sum = 0;
    for ( let k = 0; k < 9; k++ ) {
      live *= 1 - risks[ k ];
      sum += risks[ k ];
    }
    if ( rng.next() < 1 - live ) {
      let pick = rng.next() * sum;
      let k = 0;
      for ( ; k < 8; k++ ) {
        pick -= risks[ k ];
        if ( pick <= 0 ) {
          break;
        }
      }
      o.dead = CHECK_CAUSES[ k ];
    } else if ( o.energy < 0 ) {
      o.energy = 0;
    }
  }

  // 4. movement
  const means = speciesMeans( st );
  const counts = new Int16Array( TILE_COUNT );
  // hunters and the plant eaters they live on, per tile, kept current as animals move
  const pack = { prey: new Int16Array( TILE_COUNT ), hunters: new Int16Array( TILE_COUNT ) };
  for ( const o of orgs ) {
    if ( !o.dead ) {
      counts[ o.tile ]++;
      ( isHunter( o.g ) ? pack.hunters : pack.prey )[ o.tile ]++;
    }
  }
  const riskCache = new Map();
  const tileRisk = ( sp, ti ) => {
    const key = sp * TILE_COUNT + ti;
    let r = riskCache.get( key );
    if ( r === undefined ) {
      r = habitatRisks( means[ sp ], tiles[ ti ], st.nearWater[ ti ] ).total;
      riskCache.set( key, r );
    }
    return r;
  };
  for ( const o of orgs ) {
    if ( o.dead ) {
      continue;
    }
    const crowded = counts[ o.tile ] >= TILE_CAPACITY - 1;
    const hungry = o.energy < 0.25;
    const risky = tileRisk( o.sp, o.tile ) > 0.12;
    const roam = rng.next() < ( o.age === 0 ? 0.25 : 0.06 );
    if ( !crowded && !hungry && !risky && !roam ) {
      continue;
    }
    const steps = 1 + ( rng.next() < ( o.g[ GI.limbs ] - 40 ) / 60 ? 1 : 0 );
    for ( let s = 0; s < steps; s++ ) {
      const nb = NEIGHBOURS[ o.tile ];
      let best = o.tile;
      // a pure roamer leaves anyway; otherwise a new tile has to be clearly better, so
      // animals don't hop back and forth between two tiles that score about the same
      let bestScore = roam && !crowded && !hungry && !risky ? -1 : moveScore( st, o, o.tile, counts, tileRisk, pack ) + MOVE_MARGIN;
      for ( const j of nb ) {
        const tj = tiles[ j ];
        // fish never leave the water; land animals never enter it unless they are divers
        if ( !canLiveOn( o.g, tj ) ) {
          continue;
        }
        const sc = moveScore( st, o, j, counts, tileRisk, pack ) + ( roam ? rng.next() * 0.15 : 0 );
        if ( sc > bestScore ) {
          bestScore = sc;
          best = j;
        }
      }
      if ( best === o.tile ) {
        break;
      }
      counts[ o.tile ]--;
      counts[ best ]++;
      const side = isHunter( o.g ) ? pack.hunters : pack.prey;
      side[ o.tile ]--;
      side[ best ]++;
      o.tile = best;
      o.energy -= MOVE_COST;
    }
  }

  // 5 + 6. reproduction and mutation
  const lists = buildTileLists( st );
  const newborns = [];
  for ( let oi = 0; oi < orgs.length; oi++ ) {
    const m = orgs[ oi ];
    if ( m.dead || !m.female || m.age < 1 || m.energy < 0.3 ) {
      continue;
    }
    const crowd = isHunter( m.g ) ? territoryFertility( pack, m.tile ) : crowdFertility( counts[ m.tile ] );
    if ( rng.next() > BREED_CHANCE * crowd * ageFertility( m.g, m.age ) ) {
      continue;
    }
    const mate = findMate( st, m, lists );
    if ( !mate ) {
      continue;
    }
    const brood = m.g[ GI.brood ];
    const n = 1 + Math.floor( brood / 100 * 3.2 + rng.next() );
    const invest = m.energy * 0.55;
    m.energy -= invest;
    const care = 1.1 + ( 100 - brood ) / 100 * 0.7;
    const each = invest * care / n;
    const depth = Math.max( m.depth, mate.depth ) + 1;
    for ( let k = 0; k < n; k++ ) {
      const genome = recombine( m.genome, mate.genome, rng );
      mutate( genome, st.mutRate, rng );
      const young = makeOrg( st, m.sp, genome, m.tile, each, depth );
      young.tile = birthTile( st, m, young, counts, tileRisk );
      counts[ young.tile ]++;
      newborns.push( young );
    }
    if ( acc ) {
      acc.births[ m.sp ] = ( acc.births[ m.sp ] || 0 ) + n;
      if ( acc.selection ) {
        logSelection( acc.selection, gen, m, mate, n, means[ m.sp ] );
      }
    }
  }

  // crowding: on a full tile the weakest don't make it
  const all = orgs.concat( newborns );
  const crowd = Array.from( { length: TILE_COUNT }, () => [] );
  for ( const o of all ) {
    if ( !o.dead ) {
      crowd[ o.tile ].push( o );
    }
  }
  for ( const list of crowd ) {
    if ( list.length > TILE_CAPACITY ) {
      list.sort( ( a, b ) => a.energy - b.energy );
      for ( let k = 0; k < list.length - TILE_CAPACITY; k++ ) {
        list[ k ].dead = "crowding";
      }
    }
  }

  // log deaths and keep the living
  const alive = [];
  for ( const o of all ) {
    if ( o.dead ) {
      if ( acc ) {
        logDeath( st, acc, o );
      }
    } else {
      o.age++;
      alive.push( o );
    }
  }
  st.orgs = alive;

  const lineagePop = updateSpeciesStats( st );
  if ( gen % SPECIATION_EVERY === 0 ) {
    speciate( st, acc );
  }
  for ( const sp of st.species ) {
    if ( sp.extinctGen === null && sp.pop === 0 && !( sp.arrives > gen ) ) {
      sp.extinctGen = gen;
      if ( acc ) {
        const c = acc.deaths[ sp.id ] || {};
        sp.extinctCause = Object.keys( c ).sort( ( a, b ) => c[ b ] - c[ a ] )[ 0 ] || null;
        acc.extinct.push( sp.id );
      }
    }
    if ( gen % HISTORY_EVERY === 0 && ( sp.extinctGen === null || sp.extinctGen === gen ) ) {
      sp.history.push( [ gen, sp.pop ] );
    }
  }
  return lineagePop;
}

const CHECK_CAUSES = [ "starvation", "cold", "heat", "thirst", "drowning", "thin air", "terrain", "suffocation", "old age" ];

function logDeath( st, acc, o ) {
  const d = acc.deaths[ o.sp ] || ( acc.deaths[ o.sp ] = {} );
  d[ o.dead ] = ( d[ o.dead ] || 0 ) + 1;
  if ( st.species[ o.sp ].root === PLAYER_ROOT ) {
    const t = acc.lineageTileDeaths.get( o.tile ) || {};
    t[ o.dead ] = ( t[ o.dead ] || 0 ) + 1;
    acc.lineageTileDeaths.set( o.tile, t );
  }
  if ( o.dead === "predation" ) {
    const k = acc.kills[ o.sp ] || ( acc.kills[ o.sp ] = {} );
    k[ o.killer ] = ( k[ o.killer ] || 0 ) + 1;
  }
}

function buildTileLists( st ) {
  const lists = Array.from( { length: TILE_COUNT }, () => [] );
  st.orgs.forEach( ( o, i ) => {
    if ( !o.dead ) {
      lists[ o.tile ].push( i );
    }
  } );
  return lists;
}

/**
 * A random organism of another species, not too big to take, within a hunter's range: its own
 * tile first, then the tiles next to it, then one ring further. Predators range wider than the
 * plant eaters they live on, or a thinly spread prey population couldn't feed them.
 */
function spotPrey( st, p, byTile ) {
  const rng = st.rng;
  const nb = NEIGHBOURS[ p.tile ];
  for ( let tries = 0; tries < 9; tries++ ) {
    let ti = tries < 2 ? p.tile : nb[ rng.int( nb.length ) ];
    if ( tries >= 6 ) {
      const far = NEIGHBOURS[ ti ];
      ti = far[ rng.int( far.length ) ];
    }
    const here = byTile[ ti ];
    if ( !here.length ) {
      continue;
    }
    const start = rng.int( here.length );
    for ( let k = 0; k < here.length; k++ ) {
      const o = st.orgs[ here[ ( start + k ) % here.length ] ];
      if ( !o.dead && o.sp !== p.sp && o.g[ GI.size ] <= p.g[ GI.size ] + 35 ) {
        return o;
      }
    }
  }
  return null;
}

/**
 * How much of its defence an organism can use: the old, the young and the starving are easier
 * to catch. Predators take mostly these, so a kill is often an animal that would soon have died
 * anyway, and prey populations can carry their hunters.
 */
export function preyCondition( o ) {
  let c = 1;
  if ( o.age <= 1 ) {
    c *= 0.75;
  } else if ( o.age >= lifespan( o.g ) * 0.8 ) {
    c *= 0.7;
  }
  if ( o.energy < 0.2 ) {
    c *= 0.85;
  }
  return c;
}

/**
 * The hunter looks over a few animals within reach, more with keen senses, and goes for the
 * easiest. Returns { prey, chance } or null.
 */
function findPrey( st, p, byTile ) {
  const looks = 2 + Math.floor( p.g[ GI.senses ] / 40 );
  let best = null;
  for ( let k = 0; k < looks; k++ ) {
    const o = spotPrey( st, p, byTile );
    if ( !o ) {
      break;
    }
    const chance = huntChance( p.g, o.g, st.planet.tiles[ o.tile ], preyCondition( o ) );
    if ( !best || chance > best.chance ) {
      best = { prey: o, chance };
    }
  }
  return best;
}

/** Meat share from which an organism hunts (see the predation step). */
const HUNTS_FROM = 0.15;

function isHunter( g ) {
  return dietShares( g ).meat > HUNTS_FROM;
}

/** Plant eaters a hunter needs within reach to count as fed: a hunt fails more often than not. */
const PREY_PER_HUNTER = 3;

/**
 * Plant eaters within a hunter's reach from tile `ti` (the tile itself, the next ones at half
 * weight, the ring beyond at a sixth, since tiles of that ring are counted twice or so)
 * per hunter there. `extra` is 1 when the hunter asking isn't on the tile yet.
 */
function preyPerHunter( pack, ti, extra ) {
  let prey = pack.prey[ ti ];
  for ( const j of NEIGHBOURS[ ti ] ) {
    prey += pack.prey[ j ] * 0.5;
    for ( const k of NEIGHBOURS[ j ] ) {
      prey += pack.prey[ k ] / 6;
    }
  }
  return prey / Math.max( 1, pack.hunters[ ti ] + extra );
}

/**
 * How good a tile looks to an organism: habitat survival, food left per head, room.
 * For a hunter, food is the plant eaters on the tile and, at half weight, next to it (it
 * hunts there too), shared with the other hunters on the tile. Other hunters aren't food.
 */
function moveScore( st, o, ti, counts, tileRisk, pack ) {
  const risk = tileRisk( o.sp, ti );
  const t = st.planet.tiles[ ti ];
  const { plant, meat } = dietShares( o.g );
  const here = ti === o.tile ? 0 : 1;
  const n = counts[ ti ] + here;
  const plantFood = st.veg[ ti ] * plantAccess( o.g, t ) / ( o.need * n );
  const meatFood = meat > HUNTS_FROM ? preyPerHunter( pack, ti, here ) / PREY_PER_HUNTER : 0;
  const food = plant * Math.min( 1.5, plantFood ) + meat * Math.min( 1.5, meatFood );
  const room = n > TILE_CAPACITY ? 0.3 : 1;
  return ( 1 - risk ) * ( 1 - risk ) * ( 0.3 + 0.7 * Math.min( 1, food ) ) * room;
}

function findMate( st, m, lists ) {
  const orgs = st.orgs;
  const rng = st.rng;
  const tryTile = ( ti ) => {
    const here = lists[ ti ];
    if ( !here.length ) {
      return null;
    }
    const start = rng.int( here.length );
    for ( let k = 0; k < here.length; k++ ) {
      const o = orgs[ here[ ( start + k ) % here.length ] ];
      if ( !o.female && !o.dead && o.sp === m.sp && o.age >= 1 && geneDistance( o.g, m.g ) < MATE_DISTANCE ) {
        return o;
      }
    }
    return null;
  };
  const own = tryTile( m.tile );
  if ( own ) {
    return own;
  }
  for ( const j of NEIGHBOURS[ m.tile ] ) {
    const o = tryTile( j );
    if ( o ) {
      return o;
    }
  }
  // sparse populations search a little further
  for ( const j of NEIGHBOURS[ m.tile ] ) {
    for ( const k of NEIGHBOURS[ j ] ) {
      if ( k !== m.tile ) {
        const o = tryTile( k );
        if ( o ) {
          return o;
        }
      }
    }
  }
  return null;
}

/** The young stay with the mother if there is room, otherwise spread to the best free neighbour. */
function birthTile( st, m, young, counts, tileRisk ) {
  const tiles = st.planet.tiles;
  const fits = canLiveOn( young.g, tiles[ m.tile ] );
  if ( fits && counts[ m.tile ] < TILE_CAPACITY ) {
    return m.tile;
  }
  // a mutant that breathes the other element is born at the water's edge if it can be
  let best = m.tile;
  let bestRisk = fits ? 0.5 : Infinity;
  for ( const j of NEIGHBOURS[ m.tile ] ) {
    if ( counts[ j ] >= TILE_CAPACITY || !canLiveOn( young.g, tiles[ j ] ) ) {
      continue;
    }
    const r = tileRisk( m.sp, j ) + counts[ j ] * 0.02;
    if ( r < bestRisk ) {
      bestRisk = r;
      best = j;
    }
  }
  return best;
}

/** Records new species for isolated groups that drifted too far from the rest. */
function speciate( st, acc ) {
  const bySp = new Map();
  for ( const o of st.orgs ) {
    let m = bySp.get( o.sp );
    if ( !m ) {
      m = new Map();
      bySp.set( o.sp, m );
    }
    const l = m.get( o.tile );
    if ( l ) {
      l.push( o );
    } else {
      m.set( o.tile, [ o ] );
    }
  }
  for ( const [ spId, byTile ] of bySp ) {
    const all = [];
    byTile.forEach( ( l ) => all.push( ...l ) );
    const splits = findSplits( all, byTile );
    for ( const sp of splits ) {
      const parent = st.species[ spId ];
      // a founder still unnamed gets its name first: the parent keeps the plain name
      if ( !parent.named ) {
        nameSpecies( st, parent );
      }
      const taken = new Set( st.species.map( ( s ) => s.name ).filter( Boolean ) );
      const id = st.species.length;
      const mg = meanGenes( sp.orgs );
      const ml = meanLoci( sp.orgs );
      const name = traitName( geneObject( mg ), taken );
      const tilesOf = [ ...new Set( sp.orgs.map( ( o ) => o.tile ) ) ];
      const lineageCount = st.species.filter( ( s ) => s.root === parent.root ).length;
      const rec = makeSpecies( {
        id,
        name,
        parent: spId,
        root: parent.root,
        isPlayer: parent.isPlayer,
        isRival: parent.isRival,
        color: speciesColor( parent.isPlayer, mg[ GI.diet ] > 55, parent.isPlayer || parent.isRival ? lineageCount : id, parent.isRival ),
        bornGen: st.gen,
        genes: mg,
        loci: ml,
        bornWhere: describeArea( st.planet, tilesOf ),
      } );
      st.species.push( rec );
      for ( const o of sp.orgs ) {
        o.sp = id;
      }
      if ( acc ) {
        acc.newSpecies.push( { id, parent: spId, gen: st.gen, where: rec.bornWhere, dist: sp.dist } );
      }
    }
  }
  if ( bySp.size ) {
    updateSpeciesStats( st );
  }
}

/** Gives an unnamed species (the founder) its name from its current mean genes. */
export function nameSpecies( st, sp ) {
  const taken = new Set( st.species.map( ( s ) => s.name ).filter( Boolean ) );
  const orgs = st.orgs.filter( ( o ) => o.sp === sp.id );
  const g = orgs.length ? meanGenes( orgs ) : sp.meanGenes;
  sp.name = traitName( geneObject( g ), taken );
  sp.named = true;
}

/** Refreshes the mean genes and loci of every living species. */
export function refreshMeans( st ) {
  const groups = st.species.map( () => [] );
  for ( const o of st.orgs ) {
    groups[ o.sp ].push( o );
  }
  st.species.forEach( ( sp, i ) => {
    if ( groups[ i ].length ) {
      sp.meanGenes = meanGenes( groups[ i ] );
      sp.meanLoci = meanLoci( groups[ i ] );
    }
  } );
}

export function lineagePopulation( st ) {
  let n = 0;
  for ( const sp of st.species ) {
    if ( sp.root === PLAYER_ROOT ) {
      n += sp.pop;
    }
  }
  return n;
}

export function rivalPopulation( st ) {
  let n = 0;
  for ( const sp of st.species ) {
    if ( sp.isRival ) {
      n += sp.pop;
    }
  }
  return n;
}

export { clamp };
