/**
 * Browser side of the AI rival, static build: the design comes from Chrome's built-in model
 * (Prompt API, `LanguageModel`, Gemini Nano) instead of a local Ollama behind a dev server.
 * The answer is validated by rival.js, and the rival's memory of past games stays in
 * localStorage. Everything is optional: without the Prompt API the game has no rival.
 *
 * The first use may download the model. Chrome only starts that download from a user gesture,
 * so the start screen calls prepareRival() straight from the toggle's change event.
 */
import { rivalMessages, validateDesign, RIVAL_SCHEMA, memoryRecord, rememberGame, MEMORY_LIMIT } from "./rival.js";

const MEMORY_KEY = "genesis.rival.memory";
const TOGGLE_KEY = "genesis.rival.on";
export const MODEL_LABEL = "Gemini Nano (Chrome built-in AI)";
const AVAILABILITY_TIMEOUT_MS = 5000;

export const IO = {
  expectedInputs: [ { type: "text", languages: [ "en" ] } ],
  expectedOutputs: [ { type: "text", languages: [ "en" ] } ],
};

/** The base session with the system prompt already read; each design works on a clone. */
let base = null;
let progressListener = () => {};
/** Set when the model rejects RIVAL_SCHEMA: later prompts send the schema without ranges. */
let plainSchema = false;

export function promptApi() {
  return typeof self !== "undefined" && "LanguageModel" in self ? self.LanguageModel : null;
}

function withTimeout( promise, ms ) {
  return Promise.race( [
    promise,
    new Promise( ( _, fail ) => setTimeout( () => fail( new Error( "availability() timed out" ) ), ms ) ),
  ] );
}

/**
 * { status, model, error }. status: "ready" (on the device), "download" (can be downloaded
 * on the first use, from a click) or "off" (no Prompt API, or the device can't run it).
 */
export async function rivalStatus() {
  const LM = promptApi();
  if ( !LM ) {
    return { status: "off", model: MODEL_LABEL, error: "This browser has no Prompt API." };
  }
  try {
    const a = await withTimeout( LM.availability( IO ), AVAILABILITY_TIMEOUT_MS );
    if ( a === "available" ) {
      return { status: "ready", model: MODEL_LABEL };
    }
    if ( a === "downloadable" || a === "downloading" ) {
      return { status: "download", model: MODEL_LABEL };
    }
    return { status: "off", model: MODEL_LABEL, error: "The built-in model can't run on this device." };
  } catch ( err ) {
    return { status: "off", model: MODEL_LABEL, error: err.message };
  }
}

/** Download progress, 0 to 1, while the model downloads. */
export function onRivalProgress( fn ) {
  progressListener = fn;
}

function systemPrompt() {
  // the system message doesn't depend on the planet: one base session serves every design
  return rivalMessages( { planet: "", others: "", memory: [] } )[ 0 ].content;
}

/**
 * Creates the base session, or returns the one already made. Call it synchronously from a
 * click handler when the model still has to be downloaded: create() needs the user gesture.
 */
export function prepareRival() {
  const LM = promptApi();
  if ( !LM ) {
    return Promise.reject( new Error( "This browser has no Prompt API" ) );
  }
  if ( !base ) {
    base = LM.create( {
      ...IO,
      initialPrompts: [ { role: "system", content: systemPrompt() } ],
      monitor( m ) {
        m.addEventListener( "downloadprogress", ( e ) => progressListener( e.loaded ) );
      },
    } );
    base.catch( () => {
      base = null;
    } );
  }
  return base;
}

/** The schema without minimum and maximum, for a model that refuses them. validateDesign still checks ranges. */
function stripRanges( schema ) {
  if ( Array.isArray( schema ) ) {
    return schema.map( stripRanges );
  }
  if ( !schema || typeof schema !== "object" ) {
    return schema;
  }
  return Object.fromEntries( Object.entries( schema )
    .filter( ( [ k ] ) => k !== "minimum" && k !== "maximum" )
    .map( ( [ k, v ] ) => [ k, stripRanges( v ) ] ) );
}

async function ask( session, text, signal ) {
  try {
    return await session.prompt( text, { responseConstraint: plainSchema ? stripRanges( RIVAL_SCHEMA ) : RIVAL_SCHEMA, signal } );
  } catch ( err ) {
    if ( err.name !== "NotSupportedError" || plainSchema ) {
      throw err;
    }
    plainSchema = true;
    return session.prompt( text, { responseConstraint: stripRanges( RIVAL_SCHEMA ), signal } );
  }
}

/**
 * Asks the model for one design. Invalid output gets one more try with the reason attached;
 * if that fails too, this throws and the game runs without a rival. A prompt too long for
 * the model's context drops the oldest past games and tries again.
 * `context`: { planet, others } summaries. Returns the validated design plus the model name.
 */
export async function designRival( context, signal ) {
  const parent = await prepareRival();
  let memory = loadMemory().slice( 0, MEMORY_LIMIT );
  for ( ;; ) {
    const session = await parent.clone( { signal } );
    try {
      const user = rivalMessages( { ...context, memory } )[ 1 ].content;
      let text = user;
      let last = "";
      for ( let attempt = 0; attempt < 2; attempt++ ) {
        const content = await ask( session, text, signal );
        const res = validateDesign( content );
        if ( res.ok ) {
          return { ...res.design, model: MODEL_LABEL, planet: context.planet };
        }
        last = res.error;
        // the session keeps the conversation, so only the correction is sent
        text = `${ res.error } Answer again with a corrected design.`;
      }
      throw new Error( `The rival's design was invalid twice (${ last })` );
    } catch ( err ) {
      if ( err.name === "QuotaExceededError" && memory.length ) {
        memory = memory.slice( 0, Math.floor( memory.length / 2 ) );
        continue;
      }
      throw err;
    } finally {
      session.destroy();
    }
  }
}

export function loadMemory() {
  try {
    const list = JSON.parse( localStorage.getItem( MEMORY_KEY ) || "[]" );
    return Array.isArray( list ) ? list : [];
  } catch {
    return [];
  }
}

/** Saves this game's result for the rival. One record per game, updated as the game goes on. */
export function saveGame( gameId, rival, view ) {
  if ( !rival || !view || !view.rival || view.gen === 0 ) {
    return;
  }
  try {
    localStorage.setItem( MEMORY_KEY, JSON.stringify( rememberGame( loadMemory(), memoryRecord( gameId, rival, view ) ) ) );
  } catch ( err ) {
    console.warn( "Rival memory not saved:", err.message );
  }
}

export function clearMemory() {
  localStorage.removeItem( MEMORY_KEY );
}

export function rivalToggle() {
  return localStorage.getItem( TOGGLE_KEY ) === "1";
}

export function setRivalToggle( on ) {
  localStorage.setItem( TOGGLE_KEY, on ? "1" : "0" );
}
