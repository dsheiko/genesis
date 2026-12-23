/**
 * Ecology: what a tile does to an organism with a given set of genes.
 *
 * There is no fitness score. Each check below returns its own chance of death
 * for one generation; the overall survival is the product of the survivals.
 * Every function reads gene values (0..100) from a gene array indexed by GI.
 * The same functions drive the simulation, movement choices and the Fit layer,
 * so the Fit layer never disagrees with what the simulation does.
 */
import { GI } from "./genome.js";
import { clamp } from "./rng.js";

export const CAUSES = [ "starvation", "cold", "heat", "thirst", "drowning", "suffocation", "thin air", "terrain", "predation", "crowding", "old age" ];
export const CAUSE_COLORS = {
  starvation: "#c9a46a",
  cold: "#7fb0d9",
  heat: "#e0855f",
  thirst: "#d8b45a",
  drowning: "#3f86a8",
  suffocation: "#5d9e9a",
  "thin air": "#a5a0c8",
  terrain: "#8e877b",
  predation: "#c0504d",
  crowding: "#7d8a83",
  "old age": "#5f6862",
};

/** Up to about 10 organisms of any species share one tile. */
export const TILE_CAPACITY = 10;

/** Food units per unit of vegetation capacity. */
export const FOOD_PER_VEG = 20;

const S = GI.size;
const LIMBS = GI.limbs;
const SWIM = GI.swim;
const CLIMB = GI.climb;
const DIG = GI.dig;
const COAT = GI.coat;
const FAT = GI.fat;
const ARMOUR = GI.armour;
const CAMO = GI.camo;
const SENSES = GI.senses;
const DIET = GI.diet;
const METAB = GI.metab;
const WATER = GI.waterRet;
const LUNGS = GI.lungs;

/** Preferred temperature (0..1 field units) and comfort half-width for a genome. */
export function thermal( g ) {
  const ideal = 0.9 - g[ COAT ] * 0.0068 - g[ FAT ] * 0.0012 - g[ S ] * 0.0014 - ( g[ METAB ] - 50 ) * 0.0008;
  const width = 0.09 + g[ FAT ] * 0.0006 + g[ S ] * 0.0004 + g[ METAB ] * 0.0003;
  return { ideal, width };
}

/** Shelter from a burrow: diggers on soft ground escape the worst heat and cold. */
function burrow( g, t ) {
  return t.water ? 0 : g[ DIG ] / 100 * ( 0.35 + 0.65 * t.soil );
}

function excessToRisk( x, k ) {
  return x <= 0 ? 0 : 1 - Math.exp( -k * x * x );
}

/** Chance of death by cold and by heat. Seasons widen the range a tile swings through. */
export function tempRisk( g, t ) {
  const { ideal, width } = thermal( g );
  const shelter = 1 - burrow( g, t ) * 0.5;
  const lo = t.temp - t.season;
  const hi = t.temp + t.season;
  const cold = ( ideal - width - lo ) / ( width * 1.6 ) * shelter;
  const heat = ( hi - ideal - width ) / ( width * 1.6 ) * shelter;
  return { cold: excessToRisk( cold, 0.9 ), heat: excessToRisk( heat, 0.9 ) };
}

/** Chance of death by dehydration. Water and shore tiles have water to drink. */
export function thirstRisk( g, t, nearWater ) {
  if ( t.water || nearWater ) {
    return 0;
  }
  const dryness = 1 - t.moist + Math.max( 0, t.temp - 0.6 ) * 0.6;
  const need = 1.05 - g[ WATER ] / 100 * 0.9 - g[ FAT ] / 100 * 0.12 - burrow( g, t ) * 0.1;
  return clamp( ( dryness * need - 0.32 ) * 0.9, 0, 0.9 );
}

/** Swimming from which a genome counts as aquatic. */
export const AQUATIC_SWIM = 60;
/** Lungs from which an aquatic genome breathes air (whales, dolphins). */
export const AIR_LUNGS = 50;

/**
 * How a genome breathes: "gills" (fish: water only), "diver" (aquatic with lungs,
 * like whales and dolphins: water and land) or "air" (land animals: no water tiles).
 */
export function breathing( g ) {
  if ( g[ SWIM ] < AQUATIC_SWIM ) {
    return "air";
  }
  return g[ LUNGS ] < AIR_LUNGS ? "gills" : "diver";
}

/**
 * Can a genome live on this tile at all? Gill-breathers stay in water, air-breathers
 * stay on land unless they are divers. Sea ice is a walkable surface over water, so
 * both kinds use it.
 */
export function canLiveOn( g, t ) {
  if ( t.biome === "seaIce" ) {
    return true;
  }
  const mode = breathing( g );
  if ( mode === "gills" ) {
    return t.water;
  }
  return mode === "diver" || !t.water;
}

/** Drowning in water too deep, thin air on high ground. Wrong element for the lungs is fatal. */
export function breathRisk( g, t ) {
  if ( !canLiveOn( g, t ) ) {
    return t.water ? { drowning: 1, suffocation: 0, thinAir: 0 } : { drowning: 0, suffocation: 1, thinAir: 0 };
  }
  if ( t.water ) {
    if ( t.biome === "seaIce" ) {
      return { drowning: 0, suffocation: 0, thinAir: 0 };
    }
    const deep = clamp( t.depth / 0.12, 0, 1 );
    const swim = g[ SWIM ] / 100;
    const hold = g[ LUNGS ] / 100;
    if ( t.biome === "shallows" ) {
      return { drowning: clamp( 0.22 - swim * 0.35 - g[ LIMBS ] / 100 * 0.1, 0, 0.3 ), suffocation: 0, thinAir: 0 };
    }
    return { drowning: clamp( 0.3 + deep * 0.6 - swim * 0.85 - hold * 0.25, 0, 0.95 ), suffocation: 0, thinAir: 0 };
  }
  const high = t.alt - 0.2;
  const thin = high > 0 ? clamp( high * 2.2 * ( 1.1 - g[ LUNGS ] / 100 * 0.95 ), 0, 0.8 ) : 0;
  return { drowning: 0, suffocation: 0, thinAir: thin };
}

/** Can it live on this ground at all? Fins on land, long legs on cliffs. */
export function terrainRisk( g, t ) {
  if ( t.water ) {
    return 0;
  }
  let r = 0;
  const swim = g[ SWIM ];
  if ( swim > 55 ) {
    r += ( swim - 55 ) / 45 * 0.3 * ( 1 - g[ LIMBS ] / 140 );
  }
  if ( t.slope > 0.25 ) {
    const sure = g[ CLIMB ] / 100 * 0.7 + ( 100 - g[ LIMBS ] ) / 100 * 0.25 + ( g[ S ] < 50 ? 0.1 : 0 );
    r += ( t.slope - 0.25 ) * 0.5 * ( 1 - clamp( sure, 0, 0.95 ) );
  }
  if ( t.biome === "polarIce" || t.biome === "snowPeaks" ) {
    r += 0.06;
  }
  return clamp( r, 0, 0.8 );
}

/** Upkeep per generation, in food units. Bigger, faster and better-equipped bodies cost more. */
export function needOf( g, upkeepFrac ) {
  return 0.45 + upkeepFrac * 0.75 + g[ S ] / 100 * 0.35;
}

/** Share of a tile's plant food a genome can reach: canopy for climbers, water plants for swimmers. */
export function plantAccess( g, t ) {
  if ( t.water ) {
    return t.biome === "shallows" ? 0.35 + g[ SWIM ] / 100 * 0.65 : Math.pow( g[ SWIM ] / 100, 1.4 );
  }
  const ground = 1 - t.canopy;
  let a = ground + t.canopy * clamp( g[ CLIMB ] / 75, 0, 1 );
  if ( t.biome === "desert" || t.biome === "tundra" ) {
    // roots and tubers for the diggers
    a += g[ DIG ] / 100 * 0.3;
  }
  return a;
}

/** How much of the canopy a genome reaches (0..1). */
export function canopyReach( g ) {
  return clamp( ( g[ CLIMB ] - 15 ) / 60, 0, 1 );
}

/** How well a genome forages the ground pool: water plants need swimming, roots need digging. */
export function groundReach( g, t ) {
  if ( t.water ) {
    return t.biome === "shallows" ? 0.35 + g[ SWIM ] / 100 * 0.65 : Math.pow( g[ SWIM ] / 100, 1.4 );
  }
  let a = 1;
  if ( t.biome === "desert" || t.biome === "tundra" ) {
    a += g[ DIG ] / 100 * 0.35;
  }
  return a;
}

/** Plant and meat shares of the diet. Omnivores get both, at a lower yield each. */
export function dietShares( g ) {
  const d = g[ DIET ] / 100;
  const plant = clamp( 1.2 - d * 1.2, 0.12, 1 );
  const meat = clamp( d * 1.5 - 0.3, 0, 1 );
  return { plant, meat };
}

/** Lifespan in generations. A fast metabolism means a shorter life. */
export function lifespan( g ) {
  return 3 + ( 100 - g[ METAB ] ) / 100 * 3 + g[ S ] / 100 * 2;
}

export function oldAgeRisk( g, age ) {
  const span = lifespan( g );
  return age < span ? 0 : clamp( 0.35 + ( age - span ) * 0.3, 0, 1 );
}

/**
 * Predator attack strength and prey defence. A hunt succeeds based on the
 * predator's size, speed and senses against the prey's armour, camouflage,
 * speed and senses. Camouflage only works where there is cover; low light
 * favours keen senses.
 */
export function attackOf( g ) {
  return g[ S ] * 0.35 + g[ LIMBS ] * 0.3 + g[ SENSES ] * 0.35 + g[ METAB ] * 0.15 + g[ CLIMB ] * 0.05;
}

/**
 * A true burrower bolts into its burrow: from dig 40, full at 90, on any ground and best in deep
 * soil. Without it a digger is small and short-legged, the easiest prey there is.
 */
export function burrowRefuge( g, t ) {
  return clamp( ( g[ DIG ] - 40 ) / 50, 0, 1 ) * ( 10 + t.soil * 20 );
}

export function defenceOf( g, t ) {
  const cover = t.cover;
  return g[ ARMOUR ] * 0.5 + g[ CAMO ] * cover * 0.55 + g[ SENSES ] * 0.25 + g[ LIMBS ] * 0.22 + g[ METAB ] * 0.08 + g[ S ] * 0.2 + g[ DIG ] * t.soil * 0.12 + burrowRefuge( g, t );
}

/** `condition` (0..1) scales the prey's defence: the old, young and starving defend worse. */
export function huntChance( pred, prey, t, condition = 1 ) {
  const a = attackOf( pred ) * ( 0.85 + ( 1 - t.light ) * pred[ SENSES ] / 100 * 0.3 );
  const d = defenceOf( prey, t ) * condition;
  return 0.75 / ( 1 + Math.exp( -( a - d ) / 10 ) );
}

/**
 * Habitat risks for a genome on a tile, without competition or predators.
 * Returns the per-cause chances and the total chance of death.
 */
export function habitatRisks( g, t, nearWater ) {
  const tr = tempRisk( g, t );
  const br = breathRisk( g, t );
  const r = {
    cold: tr.cold,
    heat: tr.heat,
    thirst: thirstRisk( g, t, nearWater ),
    drowning: br.drowning,
    suffocation: br.suffocation,
    "thin air": br.thinAir,
    terrain: terrainRisk( g, t ),
  };
  let live = 1;
  for ( const k in r ) {
    live *= 1 - r[ k ];
  }
  r.total = 1 - live;
  return r;
}

/**
 * Fit score 0..1 for the Fit layer and for movement: habitat survival times
 * the food a lone organism of this genome would find, relative to its need.
 */
export function fitScore( g, t, nearWater, upkeepFrac ) {
  const risk = habitatRisks( g, t, nearWater ).total;
  const { plant, meat } = dietShares( g );
  const plantFood = t.vegCap * FOOD_PER_VEG * plantAccess( g, t ) / 6;
  // meat eaters need prey; on an empty planet assume a little game everywhere
  const food = plant * clamp( plantFood, 0, 1 ) + meat * 0.6;
  const need = needOf( g, upkeepFrac ) / 1.1;
  const fed = clamp( food / need, 0, 1 );
  return clamp( ( 1 - risk ) * ( 1 - risk ) * ( 0.25 + 0.75 * fed ), 0, 1 );
}
