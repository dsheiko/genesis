/**
 * Genes to anatomy. The figure renderer never reads genes: it draws the object returned here.
 *
 * Traits ramp in over a gene range instead of switching at one threshold, so a species that
 * drifts a few points changes its look a little, not all at once. Genes also act together:
 * digging thickens the forelimbs and lowers the head, swimming stretches and tapers the body
 * and shrinks the legs to flippers, long limbs tuck the belly. Lengths are in figure units,
 * the figure is about 30 units wide.
 *
 * Every gene shows over its whole range, so a mean that moves by 3 or 4 points (what the run
 * report lists) changes the figure: the big ramps above shape the body plan, and a linear part
 * under each one keeps small steps visible below and between them. Genes without a body part of
 * their own get one: metabolism the build and posture, lungs the chest, water retention a dry
 * tint and skin flecks, brood size the teats along the belly.
 *
 * Large portraits add a detail layer on top (hair, muscles, ribs, scales, teeth, toes), read
 * from the linear values in `detail`, so the side-by-side comparison shows small changes too.
 */

function clamp( v, lo, hi ) {
  return Math.max( lo, Math.min( hi, v ) );
}

/** 0 at or below a, 1 at or above b, linear between. */
export function ramp( v, a, b ) {
  return clamp( ( v - a ) / ( b - a ), 0, 1 );
}

/** Which body plan the genes add up to. Informational: the shapes follow the ramps, not this label. */
function archetypeOf( g ) {
  const scores = {
    swimmer: g.swim - g.limbs * 0.2 - 10,
    burrower: g.dig + ( 100 - g.limbs ) * 0.3 - 35,
    climber: g.climb - 15,
    runner: g.limbs * 0.9 + g.metab * 0.2 - g.size * 0.2 - 25,
    armoured: g.armour * 0.8 + g.size * 0.4 - 30,
    generalist: 40,
  };
  return Object.keys( scores ).reduce( ( a, b ) => ( scores[ b ] > scores[ a ] ? b : a ) );
}

export function createPhenotype( genes ) {
  const g = genes;
  // Each ramp starts at or just above the founder's base value (BASE_GENES), so the first
  // points a lineage gains already reshape it: +20 to +25, what selection gives in 200
  // generations, gets most of the way to hands, hooves, a curled or brush tail.
  const swimmy = ramp( g.swim, 30, 85 );
  const diggy = ramp( g.dig, 25, 90 );
  const climby = ramp( g.climb, 40, 95 );
  const runny = ramp( g.limbs, 50, 90 );
  const meaty = ramp( g.diet, 45, 90 );
  const bulky = ramp( g.size, 50, 95 );
  const fatty = ramp( g.fat, 25, 90 );
  const plated = ramp( g.armour, 15, 80 );
  const furry = ramp( g.coat, 45, 90 );
  // linear parts: no gene has a dead zone
  const brisk = ( g.metab - 50 ) / 50;
  const chest = ( g.lungs - 40 ) / 100;

  const tuck = runny * ( 1 - fatty ) * 0.9;
  const legLength = ( 2.5 + g.limbs * 0.1 ) * ( 1 - 0.55 * swimmy ) * ( 1 - 0.25 * diggy );
  const legWidth = 1.3 + g.size * 0.02 + diggy * 0.5 + plated * 0.4 - runny * 0.35 - brisk * 0.25;

  let foot = "paw";
  if ( swimmy > 0.6 ) {
    foot = "flipper";
  } else if ( climby > 0.5 && climby >= diggy ) {
    foot = "hand";
  } else if ( runny > 0.4 && meaty < 0.3 && diggy < 0.3 ) {
    foot = "hoof";
  }

  let tail = "thin";
  if ( swimmy > 0.5 ) {
    tail = "fluke";
  } else if ( climby > 0.4 ) {
    tail = "curl";
  } else if ( ramp( g.armour, 40, 90 ) > 0.35 ) {
    tail = "club";
  } else if ( furry > 0.25 ) {
    tail = "brush";
  }

  let pattern = null;
  if ( g.camo > 5 ) {
    pattern = meaty > 0.4 ? "stripes" : "spots";
  }

  const base = g.diet > 55 ? "#a0563b" : "#b59a62";

  return {
    archetype: archetypeOf( g ),
    color: base,
    body: {
      length: 14 + g.size * 0.13 + swimmy * 3 - diggy * 1.5,
      height: 6 + g.size * 0.045 + g.fat * 0.037 + g.coat * 0.015 + g.armour * 0.012 - swimmy - runny * 0.8 - brisk * 0.5,
      hump: ramp( g.fat, 30, 90 ),
      sag: fatty * ( 1 - runny * 0.5 ) + g.brood * 0.002,
      taper: Math.min( 1, swimmy + ramp( g.swim, 0, 45 ) * 0.15 ),
      shoulder: Math.max( diggy, bulky * 0.5 ),
      tuck,
      // big lungs deepen the chest under the front of the body, small ones make it shallow; 0 at the base 40
      chest,
    },
    legs: {
      length: legLength,
      width: legWidth,
      front: 1 + diggy * 0.5 + climby * 0.15,
      foot,
      claws: Math.max( diggy, climby * 0.6, meaty * 0.35, g.dig * 0.006 ),
      // digging lengthens the claws on top of that, so it shows even when climbing or diet sets them,
      // and once more at the top, where the digging ramp has ended
      digClaw: ramp( g.dig, 0, 40 ) * 1.6 + ramp( g.dig, 85, 100 ) * 0.6,
      // webbing between the toes, long before the feet turn to flippers
      web: ramp( g.swim, 5, 60 ),
    },
    tail: {
      kind: tail,
      // capped at the longest tail the sprite box takes
      length: Math.min( 14, 5 + climby * 4 + Math.min( g.climb, 40 ) * 0.05 + runny * 1.5 + swimmy * 1.5 - diggy * 2.5 + furry * 1 ),
      thickness: 0.8 + g.size * 0.008 + furry * 0.6 + swimmy * 0.6 + g.swim * 0.01,
    },
    neck: {
      length: ( runny * 2 + bulky * 1 + 1 ) * ( 1 - swimmy ) * ( 1 - diggy * 0.7 ),
      drop: diggy * 0.3,
      // a fast metabolism carries the head high, a slow one low
      lift: brisk * 2.2,
    },
    head: {
      size: 3.4 + g.size * 0.025 - diggy * 0.3,
      snout: 1.4 + g.diet * 0.035 + diggy * 1.2 + swimmy * 0.8,
      fangs: ramp( g.diet, 40, 95 ),
      ear: ( 0.8 + ( 100 - g.coat ) * 0.03 + g.senses * 0.012 ) * ( 1 - 0.75 * swimmy ) * ( 1 - 0.5 * diggy ) * ( 1 - 0.6 * ramp( g.swim, 0, 45 ) ),
      earRound: ramp( g.coat, 40, 90 ),
      eye: 0.45 + g.senses * 0.011,
      brow: ramp( g.diet, 30, 90 ),
      whiskers: ramp( g.senses, 5, 95 ),
    },
    surface: {
      fur: furry,
      // the fringe along back and belly: grows from a thin coat on, ahead of the shaggy shape
      fringe: ramp( g.coat, 0, 95 ),
      plates: ramp( g.armour, 8, 100 ),
      pattern,
      patternStrength: ramp( g.camo, 5, 95 ),
      dorsalFin: ramp( g.swim, 65, 95 ),
      // dry-adapted: a sandy tint over the coat and pale flecks of dry skin
      dry: g.waterRet / 100,
      // one teat per 4 points of brood size
      teats: Math.round( g.brood / 4 ),
    },
    // Linear 0..1 gene values for the high-detail layer of large portraits (figure.js,
    // drawDetail): there every gene draws something countable, so a few points show.
    detail: {
      coat: g.coat / 100,
      metab: g.metab / 100,
      lungs: g.lungs / 100,
      climb: g.climb / 100,
      senses: g.senses / 100,
      armour: g.armour / 100,
      fat: g.fat / 100,
      diet: g.diet / 100,
      limbs: g.limbs / 100,
    },
  };
}
