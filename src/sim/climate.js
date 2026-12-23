/**
 * Climate: orbital cycles on fixed periods plus random events, scaled by Climate tempo.
 * One ice-age cycle takes 1,000 generations at tempo x1 (one generation ~ 100 years).
 * See docs/climate-change.md and docs/genesis-idea.md section 4.
 *
 * The climate has its own random stream, so a planet's climate history is the same
 * whatever lives on it.
 */
import { Rng, mixSeed } from "./rng.js";
import { DEG, COLS, ROWS } from "./planet.js";

export const CLIMATE_PRESETS = [
  { id: "calm", label: "Calm: orbital cycles only", events: 0 },
  { id: "earth", label: "Earth-like: all events", events: 1 },
  { id: "turbulent", label: "Turbulent: events ×2", events: 2 },
];

export const TEMPO_STEPS = [ 0.25, 0.5, 1, 1.5, 2 ];

const ICE_PERIOD = 1000;
const TILT_PERIOD = 410;
const PRECESSION_PERIOD = 210;
const ICE_COOLING_SHARE = 0.9;
const ICE_DTEMP = -6 * DEG;
const ICE_SEA = -0.045;

export function makeClimate( { seed, preset = "earth", tempo = 1 } ) {
  const rng = new Rng( mixSeed( seed, 4099 ) );
  const icePeriod = ICE_PERIOD / tempo;
  return {
    seed,
    preset,
    tempo,
    events: [],
    nextId: 1,
    // start somewhere early in the cooling phase, so the first ice age is ahead
    iceOffset: Math.round( icePeriod * rng.range( 0.1, 0.45 ) ),
    tiltOffset: Math.round( rng.range( 0, TILT_PERIOD / tempo ) ),
    rng: rng.state,
  };
}

export function cloneClimate( cl ) {
  return { ...cl, events: cl.events.map( ( e ) => ( { ...e } ) ) };
}

function eventMult( preset ) {
  return ( CLIMATE_PRESETS.find( ( p ) => p.id === preset ) || CLIMATE_PRESETS[ 1 ] ).events;
}

/** Ice amount 0 (warm) .. 1 (glacial peak), and whether it is cooling. */
export function icePhase( cl, gen ) {
  const P = ICE_PERIOD / cl.tempo;
  const ph = ( ( ( gen + cl.iceOffset ) % P ) + P ) % P / P;
  if ( ph < ICE_COOLING_SHARE ) {
    return { ice: ph / ICE_COOLING_SHARE, cooling: true, toTurn: Math.round( ( ICE_COOLING_SHARE - ph ) * P ) };
  }
  return { ice: ( 1 - ph ) / ( 1 - ICE_COOLING_SHARE ), cooling: false, toTurn: Math.round( ( 1 - ph ) * P ) };
}

function eventStrength( ev, gen ) {
  if ( gen < ev.start ) {
    return 0;
  }
  const t = gen - ev.start;
  if ( t < ev.ramp ) {
    return ( t + 1 ) / ( ev.ramp + 1 );
  }
  if ( t < ev.ramp + ev.duration ) {
    return 1;
  }
  if ( ev.type === "shift" ) {
    const back = t - ev.ramp - ev.duration;
    return back < ev.ramp ? 1 - ( back + 1 ) / ( ev.ramp + 1 ) : 0;
  }
  return 0;
}

function eventEnd( ev ) {
  return ev.start + ev.ramp + ev.duration + ( ev.type === "shift" ? ev.ramp : 0 );
}

/**
 * Advances the random events to `gen`: may start new ones. Call once per generation, in order.
 * Returns the events that started at this generation.
 */
export function climateStep( cl, gen ) {
  const mult = eventMult( cl.preset ) * cl.tempo;
  cl.events = cl.events.filter( ( e ) => eventEnd( e ) >= gen - 1 || e.keep );
  if ( mult <= 0 ) {
    return [];
  }
  const rng = new Rng( cl.rng );
  const started = [];
  if ( rng.next() < mult / 60 ) {
    const global = rng.next() < 0.4;
    const deg = rng.range( 2, 5 );
    started.push( {
      id: cl.nextId++,
      type: "volcanic",
      kind: "fast",
      start: gen,
      ramp: 0,
      duration: 1 + rng.int( 3 ),
      dTemp: -deg * DEG,
      dMoist: 0,
      global,
      cx: rng.range( 4, COLS - 4 ),
      cy: rng.range( 3, ROWS - 3 ),
      radius: rng.range( 8, 14 ),
    } );
  }
  if ( rng.next() < mult / 150 ) {
    const warm = rng.next() < 0.5;
    const wet = rng.next() < 0.5;
    started.push( {
      id: cl.nextId++,
      type: "shift",
      kind: "fast",
      start: gen,
      ramp: 1 + rng.int( 5 ),
      duration: 20 + rng.int( 61 ),
      dTemp: ( warm ? 1 : -1 ) * rng.range( 1.5, 4 ) * DEG,
      dMoist: ( wet ? 1 : -1 ) * rng.range( 0.08, 0.22 ),
      global: false,
      cx: rng.range( 4, COLS - 4 ),
      cy: rng.range( 3, ROWS - 3 ),
      radius: rng.range( 7, 12 ),
    } );
  }
  cl.rng = rng.state;
  cl.events.push( ...started );
  return started;
}

/** The climate forcing at `gen`, in the form planet.applyClimate() takes. */
export function climateAt( cl, gen ) {
  const { ice } = icePhase( cl, gen );
  const tilt = Math.sin( 2 * Math.PI * ( gen + cl.tiltOffset ) / ( TILT_PERIOD / cl.tempo ) );
  const prec = Math.sin( 2 * Math.PI * gen / ( PRECESSION_PERIOD / cl.tempo ) );
  let dTemp = ice * ICE_DTEMP;
  const regional = [];
  for ( const ev of cl.events ) {
    const s = eventStrength( ev, gen );
    if ( s <= 0 ) {
      continue;
    }
    if ( ev.global ) {
      dTemp += ev.dTemp * s;
    } else {
      regional.push( { cx: ev.cx, cy: ev.cy, radius: ev.radius, dTemp: ev.dTemp * s, dMoist: ev.dMoist * s } );
    }
  }
  return {
    dTemp,
    seaOffset: ice * ICE_SEA,
    gradient: 1 + 0.12 * tilt,
    seasonN: 1 + 0.35 * prec,
    seasonS: 1 - 0.35 * prec,
    regional,
    ice,
  };
}

/** Events that were active at any point in [from, to). */
export function eventsBetween( cl, from, to ) {
  return cl.events.filter( ( e ) => e.start < to && eventEnd( e ) >= from );
}

/** "Cooling phase, glacial peak in about 300 generations." */
export function describePhase( cl, gen ) {
  const ph = icePhase( cl, gen );
  const round = ( n ) => n >= 100 ? Math.round( n / 10 ) * 10 : n;
  if ( ph.cooling ) {
    return { short: `Ice age: cooling, peak in ~${ round( ph.toTurn ) } gens`, long: `<b>Cooling phase</b>, glacial peak in about ${ round( ph.toTurn ) } generations.`, ice: ph.ice };
  }
  return { short: `Ice age: warming, warm peak in ~${ round( ph.toTurn ) } gens`, long: `<b>Warming phase</b>, warm peak in about ${ round( ph.toTurn ) } generations.`, ice: ph.ice };
}

export function nextPrecessionPeak( cl, gen ) {
  const P = PRECESSION_PERIOD / cl.tempo;
  const ph = ( gen % P ) / P;
  const peak = 0.25;
  return Math.round( ( ( peak - ph + 1 ) % 1 ) * P );
}
