/**
 * The AI rival: a second designer that plays on the player's side of the line.
 *
 * An on-device LLM (Chrome's built-in model) designs one founder genome for the planet at setup, under the same
 * rules as the player, and learns only between games from the results of its past
 * designs. It never touches the simulation: its genome is stored in the settings,
 * so replays never call the model. See docs/genesis-idea.md section 8, AI rival.
 *
 * This module is pure: prompt, schema, validation and memory records. It runs in
 * the browser and in Node tests. The network and storage live in rival-client.js.
 */
import { GENE_GROUPS, GENE_KEYS, splitLoci, upkeep, describe, role } from "../sim/genome.js";
import { BIOME_LABELS, toCelsius } from "../sim/planet.js";
import { CLIMATE_PRESETS } from "../sim/climate.js";

/** The rival's design must fit the start screen's energy budget bar (upkeep in percent). */
export const RIVAL_BUDGET = 100;
export const COLONIES_MIN = 1;
export const COLONIES_MAX = 5;
/** Past games included in the design prompt. */
export const MEMORY_LIMIT = 10;

/** What each gene costs and buys, in the words of the design doc (section 5). */
const GENE_NOTES = {
  size: "large holds heat and is strong, but eats a lot",
  limbs: "long legs give speed and range on open ground, get in the way in water and burrows",
  swim: "fins and flippers for water; 60+ makes it aquatic: with lungs under 50 it breathes with gills and can never leave the water",
  climb: "reaches canopy food in forests, helps on steep ground",
  dig: "burrows: shelter from heat, cold and predators, eases drought",
  coat: "thick keeps heat in the cold and overheats in the heat; thin sheds heat",
  fat: "survives lean years and cold",
  armour: "protects from predators, costs energy, slows you down",
  camo: "hides from predators where there is cover",
  senses: "finds food and spots predators; hunters need it",
  diet: "0 eats plants, 100 eats meat (meat eaters need prey nearby)",
  metab: "fast means more activity and young but more hunger and a shorter life",
  waterRet: "dry-adapted kidneys survive deserts and drought",
  lungs: "thin air at altitude and longer dives; land animals stay out of water unless swim 60+ and lungs 50+ (whale or dolphin)",
  brood: "many weak young grow fast when food is plentiful and starve when it isn't",
};

const GENE_LIST = GENE_GROUPS.flatMap( ( g ) => g.genes );

function word( v, lo, hi ) {
  return v < 35 ? lo : v > 65 ? hi : "medium";
}

/**
 * The planet as the rival sees it: the same facts the player has on the start screen.
 * `planet` is a built planet (makePlanet + applyClimate at gen 0), `settings` the start settings.
 */
export function planetSummary( planet, settings ) {
  const p = settings.planet;
  const land = planet.tiles.filter( ( t ) => !t.water );
  const counts = {};
  for ( const t of planet.tiles ) {
    counts[ t.biome ] = ( counts[ t.biome ] || 0 ) + 1;
  }
  const biomes = Object.entries( counts )
    .sort( ( a, b ) => b[ 1 ] - a[ 1 ] )
    .filter( ( [ , n ] ) => n / planet.tiles.length >= 0.02 )
    .map( ( [ b, n ] ) => `${ BIOME_LABELS[ b ].toLowerCase() } ${ Math.round( n / planet.tiles.length * 100 ) }%` );
  const temps = land.map( ( t ) => toCelsius( t.temp ) );
  const mean = temps.reduce( ( a, b ) => a + b, 0 ) / Math.max( 1, temps.length );
  const islands = land.filter( ( t ) => t.island ).length;
  const climate = CLIMATE_PRESETS.find( ( c ) => c.id === settings.climate.preset ) || CLIMATE_PRESETS[ 1 ];
  const parts = [
    `temperature ${ p.temp } (${ word( p.temp, "cold", "hot" ) }), moisture ${ p.moisture } (${ word( p.moisture, "dry", "wet" ) }), sea level ${ p.sea }, relief ${ p.relief }, vegetation ${ p.vegetation }, seasons ${ p.seasons }, radiation ${ p.radiation }`,
    `land ${ Math.round( land.length / planet.tiles.length * 100 ) }% of tiles${ islands ? `, ${ islands } island tiles` : "" }`,
    `land temperature ${ Math.round( Math.min( ...temps ) ) } to ${ Math.round( Math.max( ...temps ) ) } °C, mean ${ Math.round( mean ) } °C`,
    `biomes: ${ biomes.join( ", " ) }`,
    `climate: ${ climate.label.toLowerCase() }, tempo ×${ settings.climate.tempo }`,
  ];
  return parts.join( "; " );
}

/** The random species as the rival sees them: role and phenotype words, no names. */
export function othersSummary( others ) {
  if ( !others.length ) {
    return "none: the planet has no other species and no predators";
  }
  return others.map( ( o ) => `${ o.meat ? "meat eater" : "plant eater" } (${ role( o.genes ) }; ${ describe( o.genes ) })` ).join( "; " );
}

function geneLine( genes ) {
  return GENE_KEYS.map( ( k ) => `${ k } ${ genes[ k ] }` ).join( ", " );
}

function memoryLine( m, i ) {
  const fate = m.extinctGen !== null
    ? `died out at generation ${ m.extinctGen }${ m.finalCause ? ` (final decline: ${ m.finalCause })` : "" }`
    : `still alive at generation ${ m.gens }`;
  const vs = m.versus ? `, ${ m.versus }` : "";
  const causes = m.causes && m.causes.length ? `; main deaths besides old age: ${ m.causes.map( ( c ) => `${ c.cause } ${ Math.round( c.share * 100 ) }%` ).join( ", " ) }` : "";
  return `${ i + 1 }. Planet: ${ m.planet }\n   Design: ${ geneLine( m.genes ) }; diversity ${ m.diversity }; ${ m.colonies } colonies\n   Result: ${ fate }, peak population ${ m.peak }, ${ m.produced } descendant species${ vs }${ causes }`;
}

/**
 * The chat messages for one design request. `memory` is the rival's past games,
 * newest first. The player's genome is never part of the prompt.
 */
export function rivalMessages( { planet, others, memory = [] } ) {
  const genes = GENE_LIST.map( ( [ k, label, lo, hi ] ) => `- ${ k } (${ label }, 0 = ${ lo }, 100 = ${ hi }): ${ GENE_NOTES[ k ] }` ).join( "\n" );
  const system = [
    "You design the founder species for an evolution simulator and compete against a human player who designs their own.",
    "You only choose the starting genome. After that, random mutation and natural selection decide everything; nobody can steer evolution.",
    "Your goal: a lineage that survives as long as possible on this planet.",
    "",
    "Genes, each 0 to 100:",
    genes,
    "",
    `Every gene costs energy (upkeep). Total upkeep must stay at or below ${ RIVAL_BUDGET }% of the budget; a typical balanced genome costs 50 to 60%. A costly genome starves where food is scarce.`,
    `diversity (0 to 100): how much the founders vary. 0 = clones, 100 = about ±16 per gene. More gives selection material to work with.`,
    `colonies (${ COLONIES_MIN } to ${ COLONIES_MAX }): starting groups of 8, placed on the tiles where your genome fits best.`,
    "",
    "Answer with JSON only. Put a short plan (one or two sentences) first, then the genome.",
  ].join( "\n" );
  const past = memory.slice( 0, MEMORY_LIMIT );
  const user = [
    `Planet: ${ planet }.`,
    `Other species at the start: ${ others }.`,
    "",
    past.length
      ? `Your past designs and what happened to them, newest first. Learn from them: keep what worked, change what killed you.\n${ past.map( memoryLine ).join( "\n" ) }`
      : "You have no past games yet.",
    "",
    "Design your founder.",
  ].join( "\n" );
  return [ { role: "system", content: system }, { role: "user", content: user } ];
}

/** JSON schema for the Prompt API's responseConstraint. The plan comes first so the model reasons before it picks numbers. */
export const RIVAL_SCHEMA = {
  type: "object",
  properties: {
    plan: { type: "string" },
    genes: {
      type: "object",
      properties: Object.fromEntries( GENE_KEYS.map( ( k ) => [ k, { type: "integer", minimum: 0, maximum: 100 } ] ) ),
      required: GENE_KEYS,
    },
    diversity: { type: "integer", minimum: 0, maximum: 100 },
    colonies: { type: "integer", minimum: COLONIES_MIN, maximum: COLONIES_MAX },
  },
  required: [ "plan", "genes", "diversity", "colonies" ],
};

function intIn( v, lo, hi ) {
  return typeof v === "number" && Number.isFinite( v ) && Math.round( v ) === v && v >= lo && v <= hi;
}

/**
 * Checks a design against the same limits as the start screen. Returns
 * { ok: true, design: { genes, loci, diversity, colonies, plan } } or { ok: false, error }.
 * The error is written for the model, so a retry can fix it.
 */
export function validateDesign( raw ) {
  let obj = raw;
  if ( typeof obj === "string" ) {
    try {
      obj = JSON.parse( obj );
    } catch {
      return { ok: false, error: "The answer was not valid JSON." };
    }
  }
  if ( !obj || typeof obj !== "object" || !obj.genes || typeof obj.genes !== "object" ) {
    return { ok: false, error: "The answer needs a genes object." };
  }
  const bad = GENE_KEYS.filter( ( k ) => !intIn( obj.genes[ k ], 0, 100 ) );
  if ( bad.length ) {
    return { ok: false, error: `Each gene must be a whole number from 0 to 100. Missing or invalid: ${ bad.join( ", " ) }.` };
  }
  if ( !intIn( obj.diversity, 0, 100 ) ) {
    return { ok: false, error: "diversity must be a whole number from 0 to 100." };
  }
  if ( !intIn( obj.colonies, COLONIES_MIN, COLONIES_MAX ) ) {
    return { ok: false, error: `colonies must be a whole number from ${ COLONIES_MIN } to ${ COLONIES_MAX }.` };
  }
  const genes = Object.fromEntries( GENE_KEYS.map( ( k ) => [ k, obj.genes[ k ] ] ) );
  const cost = upkeep( genes );
  if ( cost > RIVAL_BUDGET ) {
    return { ok: false, error: `Total upkeep is ${ Math.round( cost ) }%, above the ${ RIVAL_BUDGET }% budget. Lower the costliest genes (size, metab, armour, brood).` };
  }
  const loci = Object.fromEntries( GENE_KEYS.map( ( k ) => [ k, splitLoci( genes[ k ], k ) ] ) );
  const plan = typeof obj.plan === "string" ? obj.plan.trim().slice( 0, 400 ) : "";
  return { ok: true, design: { genes, loci, diversity: obj.diversity, colonies: obj.colonies, plan, upkeep: Math.round( cost ) } };
}

/**
 * Identifies the setup a design was made for. When the planet, climate or random
 * species change, the design is stale and the rival designs again.
 */
export function designKey( settings ) {
  const { seed, planet, climate, othersN, othersSeed } = settings;
  return JSON.stringify( [ seed, planet, climate, othersN, othersSeed ] );
}

/**
 * One game's result for the rival's memory, from the run screen's latest view.
 * `rival` is settings.rival (with its planet summary), `view` the latest view.
 */
export function memoryRecord( gameId, rival, view ) {
  const r = view.rival;
  const lin = view.lineage;
  let versus = "";
  if ( r.extinct && !lin.extinct ) {
    versus = "the human player's lineage outlived yours";
  } else if ( !r.extinct && lin.extinct ) {
    versus = "your lineage outlived the human player's";
  } else if ( r.extinct && lin.extinct ) {
    versus = r.extinctGen > lin.extinctGen ? "you outlived the human player" : r.extinctGen < lin.extinctGen ? "the human player outlived you" : "both lineages ended together";
  } else {
    versus = r.pop >= lin.pop ? "both alive, yours larger" : "both alive, the player's larger";
  }
  return {
    id: gameId,
    at: Date.now(),
    planet: rival.planet,
    genes: { ...rival.genes },
    diversity: rival.diversity,
    colonies: rival.colonies,
    gens: view.gen,
    extinctGen: r.extinctGen,
    finalCause: r.finalCause,
    peak: r.peak,
    produced: r.produced,
    causes: r.causes.slice( 0, 3 ),
    versus,
  };
}

/** Adds or replaces one game's record, newest first, capped. */
export function rememberGame( memory, record, cap = 30 ) {
  const rest = memory.filter( ( m ) => m.id !== record.id );
  return [ record, ...rest ].slice( 0, cap );
}
