/**
 * Species: records, names, the random species at setup, and speciation.
 *
 * A species is a group that can still interbreed. When part of a species is cut
 * off and drifts far enough from the rest that its members could no longer mate
 * with them, the game records a new species.
 */
import { Rng, mixSeed } from "./rng.js";
import {
  GENE_KEYS, GENE_COUNT, GENOME_LENGTH, LOCI, geneDistance, geneObject, genomeFrom, codon, upkeepOf, express,
} from "./genome.js";
import { NEIGHBOURS } from "./planet.js";
import { fitScore } from "./ecology.js";

/** Two organisms can mate if their mean gene difference is below this. */
export const MATE_DISTANCE = 11;
/** An isolated group whose mean genes drift this far from the rest becomes a new species. */
export const SPLIT_DISTANCE = 5;
const MIN_SPLIT_GROUP = 8;

// pseudo-Latin roots for the two strongest traits: [high end, low end]
const PREFIX = {
  size: [ "Mega", "Micro" ], limbs: [ "Dolicho", "Brachy" ], swim: [ "Nato", null ], climb: [ "Scando", null ],
  dig: [ "Fosso", null ], coat: [ "Lasio", "Gymno" ], fat: [ "Pachy", "Lepto" ], armour: [ "Phracto", null ],
  camo: [ "Crypto", null ], senses: [ "Lynco", null ], diet: [ "Sarco", "Phyto" ], metab: [ "Tachy", "Brady" ],
  waterRet: [ "Sicco", "Hydro" ], lungs: [ "Pneumo", null ], brood: [ "Poly", "Oligo" ],
};
const SUFFIX = {
  size: [ "therium", "ella" ], limbs: [ "pes", "pus" ], swim: [ "nectes", null ], climb: [ "pithex", null ],
  dig: [ "mys", null ], coat: [ "thrix", "otis" ], fat: [ "gaster", "lepis" ], armour: [ "derma", null ],
  camo: [ "morpha", null ], senses: [ "ops", null ], diet: [ "odon", "phagus" ], metab: [ "dromus", "bates" ],
  waterRet: [ "psammus", "limnus" ], lungs: [ "pnoea", null ], brood: [ "tokos", "cyon" ],
};

function ranked( genes, table, skip ) {
  return GENE_KEYS
    .filter( ( k ) => k !== skip )
    .map( ( k ) => {
      const v = genes[ k ];
      const word = table[ k ][ v >= 50 ? 0 : 1 ];
      return { k, word, strength: Math.abs( v - 50 ) };
    } )
    .filter( ( x ) => x.word )
    .sort( ( a, b ) => b.strength - a.strength );
}

/**
 * Names a species from its two strongest traits, e.g. "Siccomys" (dry-adapted digger).
 * If that name is taken, the next strongest traits are tried before a numeral is added.
 */
export function traitName( genes, taken ) {
  const prefixes = ranked( genes, PREFIX ).slice( 0, 3 );
  const candidates = [];
  for ( const a of prefixes ) {
    for ( const b of ranked( genes, SUFFIX, a.k ).slice( 0, 3 ) ) {
      candidates.push( { name: a.word + b.word, strength: a.strength + b.strength } );
    }
  }
  candidates.sort( ( x, y ) => y.strength - x.strength );
  const free = candidates.find( ( c ) => !taken.has( c.name ) );
  if ( free ) {
    return free.name;
  }
  const base = candidates[ 0 ].name;
  const numerals = [ "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X" ];
  for ( const n of numerals ) {
    if ( !taken.has( `${ base } ${ n }` ) ) {
      return `${ base } ${ n }`;
    }
  }
  return `${ base } ${ taken.size }`;
}

const PLAYER_COLORS = [ "#c9a46a", "#d1a874", "#b89058", "#d8b47e", "#c49a5e", "#bfa070", "#d6a35f" ];
const PLANT_COLORS = [ "#b8a06a", "#8f9a6a", "#a88f6e", "#7f8a7a", "#b39470", "#9aa58a", "#a7a08a", "#8c9a80" ];
const MEAT_COLORS = [ "#9c5238", "#8a4a3c", "#a35f44", "#94503e" ];
const RIVAL_COLORS = [ "#7f9fc4", "#8aa9cc", "#7394bb", "#93b0d0", "#6f8fb8" ];

export function speciesColor( isPlayer, meat, n, isRival = false ) {
  if ( isPlayer ) {
    return PLAYER_COLORS[ n % PLAYER_COLORS.length ];
  }
  if ( isRival ) {
    return RIVAL_COLORS[ n % RIVAL_COLORS.length ];
  }
  const list = meat ? MEAT_COLORS : PLANT_COLORS;
  return list[ n % list.length ];
}

export function makeSpecies( { id, name, parent = null, root, isPlayer, isRival = false, color, bornGen, genes, loci, bornWhere = "" } ) {
  return {
    id,
    name,
    named: !!name,
    parent,
    root,
    isPlayer,
    isRival,
    color,
    bornGen,
    bornWhere,
    extinctGen: null,
    extinctCause: null,
    founderGenes: Array.from( genes ),
    founderLoci: Array.from( loci ),
    meanGenes: Array.from( genes ),
    meanLoci: Array.from( loci ),
    pop: 0,
    peak: 0,
    history: [],
    depth: 0,
    // death causes per run: [{ from, to, causes: {cause: n} }]
    deathLog: [],
  };
}

/** Rounded mean loci of a list of organisms. */
export function meanLoci( orgs ) {
  const sum = new Float64Array( GENOME_LENGTH );
  for ( const o of orgs ) {
    for ( let i = 0; i < GENOME_LENGTH; i++ ) {
      sum[ i ] += o.genome[ i ];
    }
  }
  return Array.from( sum, ( s ) => Math.round( s / Math.max( 1, orgs.length ) ) );
}

export function meanGenes( orgs ) {
  const sum = new Float64Array( GENE_COUNT );
  for ( const o of orgs ) {
    for ( let i = 0; i < GENE_COUNT; i++ ) {
      sum[ i ] += o.g[ i ];
    }
  }
  return Array.from( sum, ( s ) => s / Math.max( 1, orgs.length ) );
}

/**
 * Standard deviation of each gene (0..100 scale) across a list of organisms. This is the
 * variation selection can act on: a species with spread 0 in coat can't adapt to cold.
 */
export function geneSpread( orgs ) {
  const n = orgs.length;
  const out = new Array( GENE_COUNT ).fill( 0 );
  if ( n < 2 ) {
    return out;
  }
  const mean = meanGenes( orgs );
  for ( const o of orgs ) {
    for ( let i = 0; i < GENE_COUNT; i++ ) {
      const d = o.g[ i ] - mean[ i ];
      out[ i ] += d * d;
    }
  }
  return out.map( ( s ) => Math.sqrt( s / ( n - 1 ) ) );
}

/**
 * Selection differential (S) per gene: the genes of the parents, weighted by how many young
 * they had, minus the species mean at the start of the generation, before deaths. A gene the
 * breeders carry more of than the population is being selected for.
 *
 * S is logged per generation, because a sum alone can't tell selection from drift: the
 * breeders are a random sample, so S wanders even when no trait matters. Selection pushes the
 * same way generation after generation; drift doesn't.
 *
 * `sel` maps species id -> record; call once per breeding female.
 */
export function logSelection( sel, gen, m, mate, n, popMean ) {
  let s = sel[ m.sp ];
  if ( !s ) {
    s = sel[ m.sp ] = {
      gen,
      parents: new Float64Array( GENE_COUNT ),
      pop: new Float64Array( GENE_COUNT ),
      young: 0,
      sum: new Float64Array( GENE_COUNT ),
      sumSq: new Float64Array( GENE_COUNT ),
      gens: 0,
    };
  } else if ( s.gen !== gen ) {
    foldSelection( s );
    s.gen = gen;
  }
  for ( let i = 0; i < GENE_COUNT; i++ ) {
    s.parents[ i ] += n * ( m.g[ i ] + mate.g[ i ] ) / 2;
    s.pop[ i ] += n * popMean[ i ];
  }
  s.young += n;
}

/** Closes the current generation of a selection record. */
function foldSelection( s ) {
  if ( !s.young ) {
    return;
  }
  for ( let i = 0; i < GENE_COUNT; i++ ) {
    const d = ( s.parents[ i ] - s.pop[ i ] ) / s.young;
    s.sum[ i ] += d;
    s.sumSq[ i ] += d * d;
    s.parents[ i ] = 0;
    s.pop[ i ] = 0;
  }
  s.young = 0;
  s.gens++;
}

/**
 * A species' selection over a run, per gene: `total` is the summed S (gene points), `z` how
 * consistent it was (|z| >= 2: a steady push one way; near 0: drift). Null without breeding.
 */
export function selectionSummary( s ) {
  if ( !s ) {
    return null;
  }
  foldSelection( s );
  if ( s.gens < 3 ) {
    return null;
  }
  const n = s.gens;
  const total = [];
  const z = [];
  for ( let i = 0; i < GENE_COUNT; i++ ) {
    const mean = s.sum[ i ] / n;
    const sd = Math.sqrt( Math.max( 0, s.sumSq[ i ] / n - mean * mean ) * n / ( n - 1 ) );
    total.push( s.sum[ i ] );
    z.push( sd > 1e-9 ? mean / sd * Math.sqrt( n ) : 0 );
  }
  return { total, z, gens: n };
}

export function codonsOf( loci ) {
  return GENE_KEYS.map( ( k, gi ) => codon( loci.slice( gi * LOCI, gi * LOCI + LOCI ), gi ) );
}

/**
 * Rolls the random species for setup: a guaranteed food chain, about one meat eater
 * per four plant eaters (at least one meat eater with 3 or more species), random genes
 * within each role, each genome able to live somewhere on this planet.
 */
export function rollOthers( planet, n, othersSeed ) {
  const rng = new Rng( mixSeed( planet.params.seed, othersSeed, 7919 ) );
  const hunters = n >= 3 ? Math.max( 1, Math.round( n / 5 ) ) : 0;
  const near = nearWaterMask( planet );
  const list = [];
  for ( let i = 0; i < n; i++ ) {
    const meat = i < hunters;
    let best = null;
    for ( let attempt = 0; attempt < 40; attempt++ ) {
      const g = {};
      GENE_KEYS.forEach( ( k ) => {
        g[ k ] = Math.round( 10 + rng.next() * 80 );
      } );
      g.diet = meat ? 72 + Math.round( rng.next() * 28 ) : Math.round( rng.next() * 25 );
      if ( meat ) {
        // a meat eater that can't catch anything isn't a role: random, but within hunting range
        g.limbs = 45 + Math.round( rng.next() * 45 );
        g.senses = 50 + Math.round( rng.next() * 45 );
        g.size = 30 + Math.round( rng.next() * 45 );
        g.metab = 45 + Math.round( rng.next() * 40 );
        g.armour = Math.round( rng.next() * 35 );
      }
      if ( rng.next() < 0.2 ) {
        // aquatic: half are fish (gills, water only), half whale-like divers (lungs)
        g.swim = 75 + Math.round( rng.next() * 25 );
        g.lungs = rng.next() < 0.5 ? 10 + Math.round( rng.next() * 30 ) : Math.max( g.lungs, 55 );
      }
      // keep upkeep in a livable range: shave the costliest genes of an overloaded genome
      const arr = Float32Array.from( GENE_KEYS, ( k ) => g[ k ] );
      const up = upkeepOf( arr );
      if ( up > 0.62 ) {
        const f = 0.62 / up;
        const trim = meat ? [ "coat", "fat", "dig", "swim", "climb", "lungs", "waterRet", "brood", "armour" ] : [ "size", "armour", "metab", "brood", "senses", "limbs" ];
        trim.forEach( ( k ) => {
          g[ k ] = Math.round( g[ k ] * f );
        } );
      }
      const ga = Float32Array.from( GENE_KEYS, ( k ) => g[ k ] );
      const upk = upkeepOf( ga );
      let good = 0;
      for ( const t of planet.tiles ) {
        if ( fitScore( ga, t, near[ t.i ], upk ) > 0.5 ) {
          good++;
        }
      }
      if ( !best || good > best.good ) {
        best = { g, good };
      }
      if ( good >= 40 ) {
        break;
      }
    }
    list.push( { genes: best.g, meat, livable: best.good } );
  }
  rng.shuffle( list );
  let plants = 0;
  let meats = 0;
  return list.map( ( sp ) => {
    const letter = String.fromCharCode( 65 + plants + meats );
    const color = speciesColor( false, sp.meat, sp.meat ? meats : plants );
    if ( sp.meat ) {
      meats++;
    } else {
      plants++;
    }
    return { ...sp, letter, color, name: `${ sp.meat ? "Hunter" : "Grazer" } ${ letter }` };
  } );
}

export function nearWaterMask( planet ) {
  const near = new Uint8Array( planet.tiles.length );
  for ( const t of planet.tiles ) {
    if ( t.water ) {
      near[ t.i ] = 1;
      continue;
    }
    for ( const j of NEIGHBOURS[ t.i ] ) {
      if ( planet.tiles[ j ].water && planet.tiles[ j ].biome !== "seaIce" ) {
        near[ t.i ] = 1;
        break;
      }
    }
  }
  return near;
}

/**
 * Finds groups of a species that are geographically cut off from the rest and have
 * drifted past SPLIT_DISTANCE. Returns [{ orgs, dist }] for each group to split off.
 * `byTile` maps tile -> organisms of this species.
 */
export function findSplits( orgs, byTile ) {
  if ( orgs.length < MIN_SPLIT_GROUP * 2 ) {
    return [];
  }
  const seen = new Set();
  const groups = [];
  for ( const tile of byTile.keys() ) {
    if ( seen.has( tile ) ) {
      continue;
    }
    const stack = [ tile ];
    seen.add( tile );
    const members = [];
    while ( stack.length ) {
      const i = stack.pop();
      members.push( ...byTile.get( i ) );
      // a gap of one empty tile still lets animals meet: look two steps out
      for ( const j of NEIGHBOURS[ i ] ) {
        if ( byTile.has( j ) && !seen.has( j ) ) {
          seen.add( j );
          stack.push( j );
        }
        for ( const k of NEIGHBOURS[ j ] ) {
          if ( byTile.has( k ) && !seen.has( k ) ) {
            seen.add( k );
            stack.push( k );
          }
        }
      }
    }
    groups.push( members );
  }
  if ( groups.length < 2 ) {
    return [];
  }
  groups.sort( ( a, b ) => b.length - a.length );
  const main = meanGenes( groups[ 0 ] );
  const out = [];
  for ( let gi = 1; gi < groups.length; gi++ ) {
    const grp = groups[ gi ];
    if ( grp.length < MIN_SPLIT_GROUP ) {
      continue;
    }
    const dist = geneDistance( meanGenes( grp ), main );
    if ( dist > SPLIT_DISTANCE ) {
      out.push( { orgs: grp, dist } );
    }
  }
  return out;
}

export { geneObject, genomeFrom, express };
