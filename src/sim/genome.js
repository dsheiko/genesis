/**
 * Genome: 15 genes, each the sum of 4 loci (0..25), on 5 chromosomes.
 * A genome is a Uint8Array of 60 loci; gene k owns loci k*4 .. k*4+3.
 * Genes are ordered by chromosome, so each chromosome is a contiguous slice.
 */
import { Rng, clamp } from "./rng.js";

export const LOCI = 4;
export const LOCUS_MAX = 25;

export const GENE_GROUPS = [
  { id: "body", label: "Body", genes: [
    [ "size", "Body size", "small", "large" ],
    [ "limbs", "Limb length", "short", "long" ],
  ] },
  { id: "mobility", label: "Mobility", genes: [
    [ "swim", "Swimming", "none", "fins" ],
    [ "climb", "Climbing", "none", "grasping" ],
    [ "dig", "Digging", "none", "claws" ],
  ] },
  { id: "surface", label: "Surface", genes: [
    [ "coat", "Coat", "thin", "thick" ],
    [ "fat", "Fat reserves", "none", "humps" ],
  ] },
  { id: "defence", label: "Defence / Senses", genes: [
    [ "armour", "Armour", "none", "plates" ],
    [ "camo", "Camouflage", "plain", "patterned" ],
    [ "senses", "Senses", "basic", "keen" ],
  ] },
  { id: "feeding", label: "Feeding / Physiology", genes: [
    [ "diet", "Diet", "plants", "meat" ],
    [ "metab", "Metabolism", "slow", "fast" ],
    [ "waterRet", "Water retention", "drinks often", "dry-adapted" ],
    [ "lungs", "Lungs", "small", "large" ],
    [ "brood", "Brood size", "few young", "many young" ],
  ] },
];

export const CHROMOSOMES = [
  { id: "body", num: "I", name: "Body", color: "#e39a5b" },
  { id: "mobility", num: "II", name: "Mobility", color: "#5fb3d9" },
  { id: "surface", num: "III", name: "Surface", color: "#c08ad9" },
  { id: "defence", num: "IV", name: "Defence", color: "#d96b6b" },
  { id: "feeding", num: "V", name: "Feeding", color: "#7fc97f" },
];

export const GENE_KEYS = GENE_GROUPS.flatMap( ( g ) => g.genes.map( ( x ) => x[ 0 ] ) );
export const GENE_COUNT = GENE_KEYS.length;
export const GENOME_LENGTH = GENE_COUNT * LOCI;
export const GENE_LABELS = Object.fromEntries( GENE_GROUPS.flatMap( ( g ) => g.genes.map( ( x ) => [ x[ 0 ], x[ 1 ] ] ) ) );

/** Gene index by key: GI.size === 0, GI.brood === 14. */
export const GI = Object.fromEntries( GENE_KEYS.map( ( k, i ) => [ k, i ] ) );

/** [firstGene, endGene) per chromosome. */
export const CHROMO_SPANS = ( () => {
  let at = 0;
  return GENE_GROUPS.map( ( g ) => {
    const span = [ at, at + g.genes.length ];
    at += g.genes.length;
    return span;
  } );
} )();

// climb 40 reaches about 40% of the canopy (canopyReach): forests keep a quarter to a third of
// the plant food up there, and a founder that can't reach it loses the forests to the random species
export const BASE_GENES = {
  size: 50, limbs: 50, swim: 15, climb: 40, dig: 20, coat: 45, fat: 25, armour: 15,
  camo: 30, senses: 45, diet: 15, metab: 50, waterRet: 40, lungs: 40, brood: 50,
};

export const PRESETS = {
  Generalist: {},
  Runner: { size: 55, limbs: 88, coat: 30, armour: 5, senses: 60, metab: 65 },
  Swimmer: { swim: 88, limbs: 25, lungs: 80, coat: 55, fat: 45, climb: 5, dig: 5 },
  Digger: { size: 28, limbs: 22, dig: 90, coat: 40, senses: 55, waterRet: 60 },
  "Armoured grazer": { size: 72, limbs: 38, armour: 85, metab: 30, camo: 15, brood: 30 },
  "Small hunter": { size: 30, limbs: 70, diet: 88, senses: 80, camo: 65, metab: 70, brood: 35 },
};

export function presetGenes( name ) {
  return Object.assign( {}, BASE_GENES, PRESETS[ name ] || {} );
}

/** Loci per birth at a Radiation setting of 0..100. */
export function mutationRate( radiation ) {
  return 0.2 + radiation / 100 * 2;
}

function keySeed( key ) {
  return key.split( "" ).reduce( ( a, ch ) => ( a * 31 + ch.charCodeAt( 0 ) ) >>> 0, 7 );
}

/** Splits a 0..100 gene value into 4 loci (0..25) with a small deterministic spread. */
export function splitLoci( value, key ) {
  const rnd = new Rng( keySeed( key ) );
  const v = clamp( Math.round( value ), 0, 100 );
  const out = [ 0, 1, 2, 3 ].map( () => clamp( Math.round( v / 4 + ( rnd.next() - 0.5 ) * 6 ), 0, LOCUS_MAX ) );
  let diff = v - out.reduce( ( a, b ) => a + b, 0 );
  for ( let i = 0; diff !== 0 && i < 400; i++ ) {
    const j = i % 4;
    if ( diff > 0 && out[ j ] < LOCUS_MAX ) {
      out[ j ]++;
      diff--;
    } else if ( diff < 0 && out[ j ] > 0 ) {
      out[ j ]--;
      diff++;
    }
  }
  return out;
}

/** Genome from a {key: value} gene object, or from {key: [4 loci]}. */
export function genomeFrom( genesOrLoci ) {
  const genome = new Uint8Array( GENOME_LENGTH );
  GENE_KEYS.forEach( ( k, gi ) => {
    const v = genesOrLoci[ k ];
    const loci = Array.isArray( v ) ? v : splitLoci( v ?? BASE_GENES[ k ], k );
    for ( let j = 0; j < LOCI; j++ ) {
      genome[ gi * LOCI + j ] = clamp( loci[ j ], 0, LOCUS_MAX );
    }
  } );
  return genome;
}

/** Gene values (0..100) of a genome, as a Float32Array of 15. */
export function expressInto( genome, out ) {
  for ( let gi = 0; gi < GENE_COUNT; gi++ ) {
    const o = gi * LOCI;
    out[ gi ] = genome[ o ] + genome[ o + 1 ] + genome[ o + 2 ] + genome[ o + 3 ];
  }
  return out;
}

export function express( genome ) {
  return expressInto( genome, new Float32Array( GENE_COUNT ) );
}

/** A gene array as a {key: value} object, the form the UI, figures and phenotype use. */
export function geneObject( arr ) {
  const o = {};
  GENE_KEYS.forEach( ( k, i ) => {
    o[ k ] = Math.round( arr[ i ] );
  } );
  return o;
}

export function geneArray( obj ) {
  return Float32Array.from( GENE_KEYS, ( k ) => obj[ k ] );
}

/** Loci as {key: [4 loci]}. */
export function lociObject( genome ) {
  const o = {};
  GENE_KEYS.forEach( ( k, gi ) => {
    o[ k ] = Array.from( genome.subarray( gi * LOCI, gi * LOCI + LOCI ) );
  } );
  return o;
}

/** Founder variation: each locus spreads up to about ±4 at diversity 100. */
export function diversify( genome, diversity, rng ) {
  const out = genome.slice();
  const d = diversity / 100 * 4;
  if ( d <= 0 ) {
    return out;
  }
  for ( let i = 0; i < out.length; i++ ) {
    out[ i ] = clamp( Math.round( out[ i ] + rng.range( -d, d ) ), 0, LOCUS_MAX );
  }
  return out;
}

/**
 * Sexual inheritance: for each chromosome the young take the whole chromosome
 * from one parent. With `crossover` chance per chromosome, genes before a
 * random point come from one parent and the rest from the other.
 */
export function recombine( a, b, rng, crossover = 0.1 ) {
  const child = new Uint8Array( GENOME_LENGTH );
  for ( const [ g0, g1 ] of CHROMO_SPANS ) {
    const first = rng.next() < 0.5 ? a : b;
    const second = first === a ? b : a;
    let cut = g1;
    if ( g1 - g0 > 1 && rng.next() < crossover ) {
      cut = g0 + 1 + rng.int( g1 - g0 - 1 );
    }
    for ( let gi = g0; gi < g1; gi++ ) {
      const src = gi < cut ? first : second;
      const o = gi * LOCI;
      child[ o ] = src[ o ];
      child[ o + 1 ] = src[ o + 1 ];
      child[ o + 2 ] = src[ o + 2 ];
      child[ o + 3 ] = src[ o + 3 ];
    }
  }
  return child;
}

/** Chance of a macro-mutation per birth, per locus of `lociPerBirth`: about 1 in 300 births at radiation 30. */
export const MACRO_PER_LOCUS = 0.004;
/** A macro-mutation moves one whole gene by this many points, up or down. */
export const MACRO_MIN = 15;
export const MACRO_MAX = 35;

/**
 * Mutation of a newborn genome, in place. Random, never looks at the tile.
 * `lociPerBirth` is the expected number of mutated loci. Most steps are small
 * (Gaussian), about one in twelve is a large heavy-tailed jump.
 *
 * Rarely a birth also carries a macro-mutation: one gene moves 15 to 35 points at once, spread
 * over its 4 loci. Small steps average out over a large population; a macro-mutant is a visible
 * new form that selection keeps or drops, so a lineage can change its look in a few dozen
 * generations instead of drifting a few points.
 * Returns the number of loci changed.
 */
export function mutate( genome, lociPerBirth, rng ) {
  const p = lociPerBirth / GENOME_LENGTH;
  let changed = 0;
  if ( rng.next() < lociPerBirth * MACRO_PER_LOCUS ) {
    changed += macroMutate( genome, rng );
  }
  for ( let i = 0; i < GENOME_LENGTH; i++ ) {
    if ( rng.next() >= p ) {
      continue;
    }
    let step;
    if ( rng.next() < 0.08 ) {
      step = ( rng.next() < 0.5 ? -1 : 1 ) * ( 4 + Math.floor( -Math.log( 1 - rng.next() ) * 4 ) );
    } else {
      step = Math.round( rng.gauss() * 1.3 ) || ( rng.next() < 0.5 ? -1 : 1 );
    }
    const v = clamp( genome[ i ] + step, 0, LOCUS_MAX );
    if ( v !== genome[ i ] ) {
      genome[ i ] = v;
      changed++;
    }
  }
  return changed;
}

/**
 * Moves one random gene by MACRO_MIN..MACRO_MAX points in one direction, spread over its loci.
 * The part a locus can't take (it is at 0 or 25) goes to the others. Returns the loci changed.
 */
export function macroMutate( genome, rng ) {
  const gi = rng.int( GENE_COUNT );
  const dir = rng.next() < 0.5 ? -1 : 1;
  let left = MACRO_MIN + rng.int( MACRO_MAX - MACRO_MIN + 1 );
  const o = gi * LOCI;
  const before = genome.slice( o, o + LOCI );
  for ( let pass = 0; pass < 2 && left > 0; pass++ ) {
    for ( let j = 0; j < LOCI && left > 0; j++ ) {
      const room = dir > 0 ? LOCUS_MAX - genome[ o + j ] : genome[ o + j ];
      const share = Math.min( room, pass === 0 ? Math.ceil( left / ( LOCI - j ) ) : left );
      genome[ o + j ] += dir * share;
      left -= share;
    }
  }
  let changed = 0;
  for ( let j = 0; j < LOCI; j++ ) {
    if ( genome[ o + j ] !== before[ j ] ) {
      changed++;
    }
  }
  return changed;
}

/** Mean absolute gene difference between two gene arrays (0..100). */
export function geneDistance( ga, gb ) {
  let s = 0;
  for ( let i = 0; i < GENE_COUNT; i++ ) {
    s += Math.abs( ga[ i ] - gb[ i ] );
  }
  return s / GENE_COUNT;
}

/** Locus-level distance: share of the genome that differs, weighted by size. */
export function lociDistance( a, b ) {
  let s = 0;
  for ( let i = 0; i < GENOME_LENGTH; i++ ) {
    s += Math.abs( a[ i ] - b[ i ] );
  }
  return s / GENOME_LENGTH;
}

/** Gene points per codon step: a codon changes when its gene moves about this far, about what the figure shows. */
export const CODON_STEP = 8;

/**
 * The codon of one gene, read from its value (sum of the 4 loci) in steps of CODON_STEP, so a
 * changed codon means a visible change in the trait, not a 1-point drift. gi (the gene index)
 * gives each gene its own spelling; within one gene every step has a different codon.
 * Fingerprint only, no effect on biology.
 */
export function codon( loci, gi = 0 ) {
  const v = loci[ 0 ] + loci[ 1 ] + loci[ 2 ] + loci[ 3 ];
  const step = Math.floor( clamp( v, 0, 100 ) / CODON_STEP );
  // 37 is odd, so steps 0..12 land on different codons of the 64
  const n = ( step * 37 + gi * 11 ) & 63;
  const B = "ACGT";
  return B[ n & 3 ] + B[ ( n >>> 2 ) & 3 ] + B[ ( n >>> 4 ) & 3 ];
}

/** Upkeep weights per gene: every gene costs energy, some more than others. */
export const UPKEEP_WEIGHTS = {
  size: 1.2, limbs: 0.8, swim: 0.7, climb: 0.6, dig: 0.6, coat: 0.6, fat: 0.7, armour: 1.1,
  camo: 0.4, senses: 0.7, diet: 0.2, metab: 1.2, waterRet: 0.5, lungs: 0.6, brood: 0.9,
};
const UPKEEP_SCALE = 1.45;
const UPKEEP_MAX = Object.values( UPKEEP_WEIGHTS ).reduce( ( a, b ) => a + b * 100, 0 );
const UPKEEP_W = GENE_KEYS.map( ( k ) => UPKEEP_WEIGHTS[ k ] );

/** Upkeep in percent of the budget (0..145). With `keys`, only the cost of those genes. */
export function upkeep( g, keys ) {
  let sum = 0;
  GENE_KEYS.forEach( ( k ) => {
    if ( !keys || keys.includes( k ) ) {
      sum += UPKEEP_WEIGHTS[ k ] * g[ k ];
    }
  } );
  return ( sum / UPKEEP_MAX ) * 100 * UPKEEP_SCALE;
}

/** The same upkeep from a gene array, as a 0..1.45 fraction. */
export function upkeepOf( arr ) {
  let sum = 0;
  for ( let i = 0; i < GENE_COUNT; i++ ) {
    sum += UPKEEP_W[ i ] * arr[ i ];
  }
  return sum / UPKEEP_MAX * UPKEEP_SCALE;
}

/** The phenotype in words. The figure, the card and any AI prompt come from this. */
export function describe( g ) {
  const words = [];
  if ( g.size > 66 ) {
    words.push( "large" );
  } else if ( g.size < 34 ) {
    words.push( "small" );
  }
  if ( g.swim > 66 ) {
    words.push( "finned swimmer" );
  } else if ( g.limbs > 66 ) {
    words.push( "long-legged runner" );
  } else if ( g.dig > 66 ) {
    words.push( "burrower" );
  } else if ( g.climb > 66 ) {
    words.push( "climber" );
  } else {
    words.push( "walker" );
  }
  words.push( g.coat > 60 ? "thick coat" : g.coat < 35 ? "thin coat, large ears" : "medium coat" );
  if ( g.armour > 55 ) {
    words.push( "armoured" );
  }
  if ( g.camo > 60 ) {
    words.push( "patterned" );
  }
  if ( g.fat > 55 ) {
    words.push( "fat hump" );
  }
  if ( g.waterRet > 65 ) {
    words.push( "dry-adapted" );
  }
  words.push( g.diet > 55 ? "meat eater" : g.diet > 40 ? "omnivore" : "plant eater" );
  return words.join( ", " );
}

/** Short role, used in lists: "long-legged grazer", "small hunter". */
export function role( g ) {
  const eater = g.diet > 55 ? "hunter" : "grazer";
  if ( g.swim > 66 ) {
    return `swimming ${ eater }`;
  }
  if ( g.armour > 60 ) {
    return `armoured ${ eater }`;
  }
  if ( g.dig > 66 ) {
    return `digging ${ eater }`;
  }
  if ( g.climb > 66 ) {
    return `climbing ${ eater }`;
  }
  if ( g.limbs > 66 ) {
    return `long-legged ${ eater }`;
  }
  if ( g.coat > 66 ) {
    return `thick-coated ${ eater }`;
  }
  if ( g.size < 34 ) {
    return `small ${ eater }`;
  }
  if ( g.size > 66 ) {
    return `large ${ eater }`;
  }
  return eater;
}

/** The word for a gene value: low end, medium, high end. */
export function geneWord( key, v ) {
  const g = GENE_GROUPS.flatMap( ( x ) => x.genes ).find( ( x ) => x[ 0 ] === key );
  return v < 35 ? g[ 2 ] : v > 65 ? g[ 3 ] : "medium";
}
