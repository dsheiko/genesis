/**
 * Selection experiments: does the engine evolve in the direction biology says it should?
 *
 * Each experiment runs the founder alone (or with random species) on a planet preset for
 * a few hundred generations and checks which way the gene means moved. Results are averaged
 * over several seeds, because one run can drift either way by chance.
 *
 * Expectations the engine doesn't meet yet are marked `todo`: they run and report, but don't
 * fail the suite. Remove the flag once a change makes them pass.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld, stepGeneration } from "../src/sim/world.js";
import { PLANET_PRESETS, makePlanet, NEIGHBOURS } from "../src/sim/planet.js";
import { presetGenes, genomeFrom, lociObject, express, upkeepOf, GI, GENE_COUNT } from "../src/sim/genome.js";
import { fitScore, canLiveOn } from "../src/sim/ecology.js";
import { nearWaterMask, geneSpread, meanGenes } from "../src/sim/species.js";

const SEEDS = [ 11, 22, 33 ];
const GENS = 300;
const FOUNDER = presetGenes( "Generalist" );

/** Up to four well-fitting colony tiles, spread apart, like a player would pick. */
function pickColonies( planet, g ) {
  const near = nearWaterMask( planet );
  const up = upkeepOf( g );
  const good = planet.tiles
    .filter( ( t ) => canLiveOn( g, t ) )
    .map( ( t ) => ( { i: t.i, f: fitScore( g, t, near[ t.i ], up ) } ) )
    .filter( ( x ) => x.f > 0.2 )
    .sort( ( a, b ) => b.f - a.f );
  const out = [];
  for ( const x of good ) {
    if ( out.length >= 4 ) {
      break;
    }
    if ( out.every( ( p ) => Math.abs( p - x.i ) > 200 ) ) {
      out.push( x.i );
    }
  }
  return out;
}

function makeExperiment( { preset, seed, othersN = 0, othersSeed = 1, diversity = 60 } ) {
  const planetSettings = PLANET_PRESETS[ preset ];
  const planet = makePlanet( { seed, ...planetSettings } );
  return createWorld( {
    seed,
    planet: planetSettings,
    climate: { preset: "calm", tempo: 1 },
    founderLoci: lociObject( genomeFrom( FOUNDER ) ),
    diversity,
    othersN,
    othersSeed,
    colonies: pickColonies( planet, express( genomeFrom( FOUNDER ) ) ),
    experiment: "colonise",
  } );
}

function lineage( st ) {
  return st.orgs.filter( ( o ) => st.species[ o.sp ].root === 0 );
}

function step( st, n ) {
  for ( let i = 0; i < n; i++ ) {
    stepGeneration( st, null );
  }
}

const runs = new Map();

/** Mean genes of the founder's lineage after GENS generations, averaged over the SEEDS it survived. Cached. */
function evolved( preset, othersN = 0 ) {
  const key = `${ preset }/${ othersN }`;
  if ( !runs.has( key ) ) {
    // a marginal planet can lose a lineage by bad luck; one loss in three is fine
    const survivors = [];
    for ( const seed of SEEDS ) {
      const st = makeExperiment( { preset, seed, othersN } );
      step( st, GENS );
      const orgs = lineage( st );
      if ( orgs.length ) {
        survivors.push( meanGenes( orgs ) );
      }
    }
    assert.ok( survivors.length >= SEEDS.length - 1, `${ key }: the lineage died out in ${ SEEDS.length - survivors.length } of ${ SEEDS.length } runs` );
    runs.set( key, Array.from( { length: GENE_COUNT }, ( _, i ) => survivors.reduce( ( a, g ) => a + g[ i ], 0 ) / survivors.length ) );
  }
  return runs.get( key );
}

test( "a hothouse selects thin coats", () => {
  const coat = evolved( "Hothouse" )[ GI.coat ];
  assert.ok( coat < FOUNDER.coat - 10, `coat ${ coat.toFixed( 1 ) }, founder ${ FOUNDER.coat }` );
} );

test( "an ice world keeps thicker coats than a hothouse", () => {
  const ice = evolved( "Ice world" )[ GI.coat ];
  const hot = evolved( "Hothouse" )[ GI.coat ];
  assert.ok( ice - hot >= 8, `ice ${ ice.toFixed( 1 ) }, hot ${ hot.toFixed( 1 ) }` );
} );

test( "predators kill the shorter-legged prey on a tile", () => {
  // Selection measured where it acts: each animal the hunters take from the founder's lineage
  // against the lineage's mean leg length on the same tile that generation. Comparing tiles would
  // mix in where long-legged animals live, and comparing whole runs is lost in drift (see below).
  // The bias per kill is small (about var(limbs) times 1% per point of leg), so the founders
  // start with diversity 100 to give legs some spread, and the test counts setups, not points.
  // With legs taken out of defenceOf, 6 or 7 setups in 17 to 19 come out negative; with legs
  // counted, 14 to 19 of 15 to 20.
  const setups = [];
  for ( const preset of [ "Hothouse", "Earth-like" ] ) {
    for ( const seed of [ 11, 22, 33, 44, 55 ] ) {
      for ( const othersSeed of [ 2, 3 ] ) {
        setups.push( [ preset, seed, othersSeed ] );
      }
    }
  }
  let counted = 0;
  let shorter = 0;
  let sum = 0;
  let kills = 0;
  for ( const [ preset, seed, othersSeed ] of setups ) {
    const st = makeExperiment( { preset, seed, othersN: 6, othersSeed, diversity: 100 } );
    let k = 0;
    let bias = 0;
    for ( let g = 0; g < 150; g++ ) {
      const line = lineage( st );
      if ( !line.length ) {
        break;
      }
      const tileLegs = new Map();
      for ( const o of line ) {
        const t = tileLegs.get( o.tile ) || [ 0, 0 ];
        t[ 0 ] += o.g[ GI.limbs ];
        t[ 1 ]++;
        tileLegs.set( o.tile, t );
      }
      const before = line.map( ( o ) => [ o, o.tile ] );
      stepGeneration( st, null );
      for ( const [ o, tile ] of before ) {
        if ( o.dead === "predation" ) {
          const t = tileLegs.get( tile );
          bias += o.g[ GI.limbs ] - t[ 0 ] / t[ 1 ];
          k++;
        }
      }
    }
    // hunters take hold in about two thirds of these worlds; too few kills say nothing
    if ( k >= 200 ) {
      counted++;
      if ( bias < 0 ) {
        shorter++;
      }
      sum += bias;
      kills += k;
    }
  }
  assert.ok( counted >= 10, `hunters took hold in only ${ counted } of ${ setups.length } worlds` );
  assert.ok( shorter >= counted * 0.75, `killed prey had shorter legs than their tile in ${ shorter } of ${ counted } worlds` );
  assert.ok( sum / kills < 0, `mean leg difference of killed prey ${ ( sum / kills ).toFixed( 3 ) }` );
} );

test( "predators select faster prey over a run", { todo: "the kill bias is real (test above) but moves mean legs about 0.03 a generation; two worlds drift about ±7 apart in 300 generations, so three pairs can't show it. Over 20 pairs the gap averages +1.3 to +1.7" }, () => {
  // the same world twice, once with its meat eaters arriving and once without. Hunters take
  // hold in about a third of the worlds; these three are ones where they do and the founder lives.
  const setups = [ [ "Hothouse", 22, 2 ], [ "Hothouse", 33, 2 ], [ "Earth-like", 22, 2 ] ];
  let hunted = 0;
  let alone = 0;
  for ( const [ preset, seed, othersSeed ] of setups ) {
    for ( const withHunters of [ true, false ] ) {
      const st = makeExperiment( { preset, seed, othersN: 6, othersSeed } );
      if ( !withHunters ) {
        st.species.forEach( ( sp ) => {
          if ( sp.arrives ) {
            sp.arrives = Infinity;
          }
        } );
      }
      step( st, GENS );
      const orgs = lineage( st );
      assert.ok( orgs.length, `${ preset } ${ seed }: the founder died out` );
      const limbs = meanGenes( orgs )[ GI.limbs ] / setups.length;
      if ( withHunters ) {
        hunted += limbs;
      } else {
        alone += limbs;
      }
    }
  }
  // long legs are the founder's cheapest escape: armour costs more upkeep and doesn't rise
  assert.ok( hunted - alone >= 2, `legs with hunters ${ hunted.toFixed( 1 ) }, without ${ alone.toFixed( 1 ) }` );
} );

test( "a desert selects water retention", { todo: "thirst barely selects: shore tiles give water and the founder stays near them" }, () => {
  const desert = evolved( "Desert planet" )[ GI.waterRet ];
  const earth = evolved( "Earth-like" )[ GI.waterRet ];
  assert.ok( desert - earth >= 6, `desert ${ desert.toFixed( 1 ) }, earth ${ earth.toFixed( 1 ) }` );
} );

test( "metabolism doesn't rise without a reason", { todo: "halved since breeding stopped favouring it (+10 to +5.6 on 8 seeds), the rest comes from faster foraging in plant sharing" }, () => {
  const metab = evolved( "Earth-like" )[ GI.metab ];
  assert.ok( Math.abs( metab - FOUNDER.metab ) < 6, `metabolism ${ metab.toFixed( 1 ) }, founder ${ FOUNDER.metab }` );
} );

test( "a bottleneck reduces genetic variation", () => {
  // the same world twice: one keeps everyone, one keeps only a few animals from one place
  const spreadOf = ( orgs ) => geneSpread( orgs ).reduce( ( a, b ) => a + b, 0 ) / GENE_COUNT;
  const control = makeExperiment( { preset: "Earth-like", seed: 22 } );
  const st = makeExperiment( { preset: "Earth-like", seed: 22 } );
  step( control, 60 );
  step( st, 60 );
  const counts = new Map();
  lineage( st ).forEach( ( o ) => counts.set( o.tile, ( counts.get( o.tile ) || 0 ) + 1 ) );
  const home = [ ...counts ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] )[ 0 ][ 0 ];
  const keep = new Set( [ home, ...NEIGHBOURS[ home ] ] );
  // the youngest, so the survivors still have their breeding years ahead
  st.orgs = st.orgs.filter( ( o ) => keep.has( o.tile ) ).sort( ( a, b ) => a.age - b.age ).slice( 0, 10 );
  step( control, 40 );
  step( st, 40 );
  const orgs = lineage( st );
  assert.ok( orgs.length > 20, `the survivors didn't recover: ${ orgs.length }` );
  const after = spreadOf( orgs );
  const normal = spreadOf( lineage( control ) );
  assert.ok( after < normal * 0.8, `spread after the bottleneck ${ after.toFixed( 2 ) }, without it ${ normal.toFixed( 2 ) }` );
} );

test( "the report tells selection from drift", async () => {
  const { runGenerations } = await import( "../src/sim/run.js" );
  const st = makeExperiment( { preset: "Hothouse", seed: 22 } );
  const report = runGenerations( st, GENS );
  const mine = report.changes.find( ( c ) => c.isPlayer );
  assert.ok( mine, "no gene change reported for the lineage" );
  const coat = mine.genes.find( ( g ) => g.key === "coat" );
  assert.ok( coat, `coat not among the top changes: ${ mine.genes.map( ( g ) => g.key ).join( ", " ) }` );
  assert.ok( coat.to < coat.from );
  assert.equal( coat.driver, "selection", `z ${ coat.z }, selection ${ coat.selection }` );
  for ( const g of mine.genes ) {
    assert.ok( [ "selection", "drift" ].includes( g.driver ) );
    assert.ok( g.spreadTo >= 0 );
  }
} );
