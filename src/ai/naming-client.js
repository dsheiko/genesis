/**
 * Species names from Chrome's built-in model (Prompt API, Gemini Nano), on the main thread.
 * The simulation keeps its trait names; this module keeps a map from trait name to
 * { name, description } for the current game and asks the model one species at a time.
 *
 * Optional: it only runs when the model is already on the device. It never starts the
 * download (that needs a click, and belongs to the rival toggle on the start screen).
 * A species whose answer fails twice keeps its trait name.
 */
import { promptApi, IO } from "./rival-client.js";
import { NAME_SYSTEM, nameSchema, namePrompt, validateName, namingOrder } from "./naming.js";

/** trait name -> { name, genus, description } */
let names = new Map();
/** trait names already asked about this game, answered or not */
let asked = new Set();
let queue = [];
let busy = false;
let abort = null;
let base = null;
let ready = null;
let listener = () => {};

/** True when the model is on the device. Checked once per page. */
function modelReady() {
  if ( !ready ) {
    const LM = promptApi();
    ready = LM
      ? LM.availability( IO ).then( ( a ) => a === "available", () => false )
      : Promise.resolve( false );
  }
  return ready;
}

function session() {
  if ( !base ) {
    base = promptApi().create( { ...IO, initialPrompts: [ { role: "system", content: NAME_SYSTEM } ] } );
    base.catch( () => {
      base = null;
    } );
  }
  return base;
}

/** Called after each new name, to redraw what shows names. */
export function onNamed( fn ) {
  listener = fn;
}

/** The model's name for a trait name, or null. */
export function aiName( traitName ) {
  return names.get( traitName ) || null;
}

/** The name to show: the model's binomial when there is one, else the trait name. */
export function displayName( traitName ) {
  const n = names.get( traitName );
  return n ? n.name : traitName;
}

/** Drops this game's names and stops the request in flight. Call when a new game starts. */
export function resetNames() {
  names = new Map();
  asked = new Set();
  queue = [];
  if ( abort ) {
    abort.abort();
    abort = null;
  }
}

/**
 * Queues every named species of a view that has no model name yet.
 * `habitat(sp)` gives the species' habitat in words.
 */
export function nameSpeciesOf( view, habitat ) {
  const byId = new Map( view.species.map( ( s ) => [ s.id, s ] ) );
  for ( const sp of namingOrder( view.species ) ) {
    if ( asked.has( sp.name ) ) {
      continue;
    }
    asked.add( sp.name );
    const parent = sp.parent !== null ? byId.get( sp.parent ) : null;
    queue.push( { trait: sp.name, parentTrait: parent ? parent.name : null, words: sp.words, role: sp.role, habitat: habitat( sp ) } );
  }
  pump();
}

async function pump() {
  if ( busy || !queue.length ) {
    return;
  }
  busy = true;
  try {
    if ( !await modelReady() ) {
      queue = [];
      return;
    }
    while ( queue.length ) {
      const job = queue.shift();
      const ctrl = new AbortController();
      abort = ctrl;
      const mine = names;
      try {
        const res = await nameOne( job, ctrl.signal );
        if ( res && mine === names ) {
          names.set( job.trait, res );
          listener( job.trait );
        }
      } catch ( err ) {
        if ( err.name === "AbortError" ) {
          continue;
        }
        console.warn( `Species name for ${ job.trait } failed:`, err.message );
        if ( err.name === "NotSupportedError" || err.name === "NotAllowedError" ) {
          queue = [];
        }
      } finally {
        if ( abort === ctrl ) {
          abort = null;
        }
      }
    }
  } finally {
    busy = false;
  }
}

async function nameOne( job, signal ) {
  const parent = job.parentTrait ? names.get( job.parentTrait ) : null;
  const genus = parent ? parent.genus : null;
  const taken = new Set( [ ...names.values() ].map( ( n ) => n.name ) );
  const s = await ( await session() ).clone( { signal } );
  try {
    const schema = nameSchema( !!genus );
    let text = namePrompt( job, genus, [ ...taken ] );
    for ( let attempt = 0; attempt < 2; attempt++ ) {
      const raw = await s.prompt( text, { responseConstraint: schema, signal } );
      const res = validateName( raw, genus, taken );
      if ( res.ok ) {
        return { name: res.name, genus: res.genus, description: res.description };
      }
      text = `${ res.error } Answer again.`;
    }
    console.info( `Species name for ${ job.trait }: two invalid answers, the trait name stays.` );
    return null;
  } finally {
    s.destroy();
  }
}
