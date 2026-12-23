// Runs seeds in Node for tuning: `npm run headless -- --gens 1000 --seeds 11,222,48213 --preset Generalist`
// Prints per-seed lineage survival, species counts, speciation and predators, plus timing.
import { parseArgs } from "node:util";
import { SimHost } from "../src/sim/host.js";
import { presetGenes, genomeFrom, lociObject, GI } from "../src/sim/genome.js";
import { makePlanet, PLANET_PRESETS } from "../src/sim/planet.js";
import { nearWaterMask } from "../src/sim/species.js";
import { fitMap } from "../src/sim/run.js";

const { values } = parseArgs( {
  options: {
    gens: { type: "string", default: "500" },
    run: { type: "string", default: "100" },
    seeds: { type: "string", default: "11,222,3333,48213,777,9001,1234,5150" },
    preset: { type: "string", default: "Generalist" },
    planet: { type: "string", default: "Earth-like" },
    climate: { type: "string", default: "earth" },
    others: { type: "string", default: "8" },
    verbose: { type: "boolean", default: false },
  },
} );

const gens = Number( values.gens );
const runLen = Number( values.run );
const planetSettings = PLANET_PRESETS[ values.planet ];
const founderGenes = presetGenes( values.preset );

/** The colonies a player would pick: the three best-fit tiles, spread apart. */
function pickColonies( seed ) {
  const planet = makePlanet( { seed, ...planetSettings } );
  const fit = fitMap( planet, nearWaterMask( planet ), founderGenes );
  const order = planet.tiles.map( ( t ) => t.i ).sort( ( a, b ) => fit[ b ] - fit[ a ] );
  const out = [];
  for ( const i of order ) {
    const t = planet.tiles[ i ];
    if ( out.every( ( j ) => Math.hypot( planet.tiles[ j ].x - t.x, planet.tiles[ j ].y - t.y ) > 4 ) ) {
      out.push( i );
    }
    if ( out.length === 3 ) {
      break;
    }
  }
  return out;
}

const t0 = Date.now();
let survived = 0;
const seeds = values.seeds.split( "," ).map( Number );
for ( const seed of seeds ) {
  const host = new SimHost();
  host.init( {
    seed,
    planet: planetSettings,
    climate: { preset: values.climate, tempo: 1 },
    founderLoci: lociObject( genomeFrom( founderGenes ) ),
    diversity: 50,
    othersN: Number( values.others ),
    othersSeed: 7,
    colonies: pickColonies( seed ),
    experiment: "none",
  } );
  let res;
  let speciated = 0;
  while ( host.st.gen < gens ) {
    res = host.run( Math.min( runLen, gens - host.st.gen ) );
    speciated += res.report.lineage.newSpecies.length;
    if ( values.verbose ) {
      const r = res.report;
      console.info( `  ${ r.from }-${ r.to }: lineage ${ r.lineage.popAfter } (${ r.lineage.change }%), ` +
        `climate ${ r.climate.dTempC } °C, sea ${ r.climate.seaMetres } m, events ${ r.climate.events.length }` );
    }
    if ( res.view.lineage.extinct ) {
      break;
    }
  }
  const v = res.view;
  const alive = v.species.filter( ( s ) => s.pop > 0 );
  const hunters = alive.filter( ( s ) => s.genes.diet > 55 );
  if ( !v.lineage.extinct ) {
    survived++;
  }
  const yours = alive.filter( ( s ) => s.isPlayer ).map( ( s ) => `${ s.name } ${ s.pop }` ).join( ", " );
  console.info( `seed ${ seed }: gen ${ v.gen } ${ v.lineage.extinct ? `LINEAGE EXTINCT at ${ v.lineage.extinctGen } (${ v.lineage.finalCause })` : `lineage ${ v.lineage.pop } [${ yours }]` }` +
    ` | species alive ${ alive.length }/${ v.species.length } | lineage splits ${ speciated } | hunters ${ hunters.map( ( h ) => `${ h.name } ${ h.pop }` ).join( ", " ) || "none" }` );
}
console.info( `lineage survived ${ survived }/${ seeds.length } · ${ ( ( Date.now() - t0 ) / 1000 ).toFixed( 1 ) } s` );
void GI;
