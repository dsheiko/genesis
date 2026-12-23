/**
 * Species names from the built-in model: prompt, schema and checks. No browser APIs here,
 * so the tests can run it; naming-client.js talks to the model.
 *
 * The simulation keeps its own trait names (from the two strongest traits, the same for a
 * seed every time). The model's binomial is a display layer on top: the run screen shows it
 * where it has one and falls back to the trait name everywhere else.
 */

export const NAME_SYSTEM = [
  "You name species for the field guide of an artificial world.",
  "A name is a pseudo-Latin binomial: a genus and a species epithet, like Ursus maritimus or Pachyderma lacustris.",
  "Build both words from Latin or Greek roots that fit the body and the habitat you are given. Don't use names of real animals.",
  "The description is one sentence of at most 20 words: how the animal looks and where it lives.",
  "Use only the traits and habitat given. No numbers, no proper names, no causes or history, no em dashes.",
].join( " " );

/** With a parent's genus the model writes only the epithet: a daughter species keeps the genus. */
export function nameSchema( hasGenus ) {
  const props = {
    epithet: { type: "string" },
    description: { type: "string" },
  };
  if ( !hasGenus ) {
    return { type: "object", properties: { genus: { type: "string" }, ...props }, required: [ "genus", "epithet", "description" ] };
  }
  return { type: "object", properties: props, required: [ "epithet", "description" ] };
}

/**
 * The user prompt for one species.
 * `sp`: { words, role, habitat }, `genus`: the parent's genus or null, `taken`: full names in use.
 */
export function namePrompt( { words, role, habitat }, genus, taken = [] ) {
  const lines = [
    `Body and habits: ${ words }.`,
    `Role: ${ role }.`,
    `Habitat: ${ habitat || "unknown" }.`,
  ];
  if ( genus ) {
    lines.push( `It split from a species of the genus ${ genus }. Keep that genus and write only a new epithet.` );
  }
  if ( taken.length ) {
    lines.push( `Names already used, don't repeat them: ${ taken.slice( -30 ).join( ", " ) }.` );
  }
  return lines.join( "\n" );
}

const GENUS = /^[A-Z][a-z]{3,15}$/;
const EPITHET = /^[a-z]{4,16}$/;
const MAX_WORDS = 20;

/**
 * Parses and checks one answer. Returns { ok, name, description } or { ok: false, error }.
 * `genus`: the parent's genus when the model was told to keep it; `taken`: full names in use.
 */
export function validateName( raw, genus, taken = new Set() ) {
  let data = raw;
  if ( typeof raw === "string" ) {
    try {
      data = JSON.parse( raw );
    } catch {
      return { ok: false, error: "The answer was not valid JSON." };
    }
  }
  if ( !data || typeof data !== "object" ) {
    return { ok: false, error: "The answer was not a JSON object." };
  }
  const g = genus || String( data.genus || "" ).trim();
  const e = String( data.epithet || "" ).trim().toLowerCase();
  if ( !GENUS.test( g ) ) {
    return { ok: false, error: `The genus "${ g }" must be one capitalised word of 4 to 16 letters.` };
  }
  if ( !EPITHET.test( e ) ) {
    return { ok: false, error: `The epithet "${ e }" must be one lowercase word of 4 to 16 letters.` };
  }
  const name = `${ g } ${ e }`;
  if ( taken.has( name ) ) {
    return { ok: false, error: `${ name } is already used.` };
  }
  const description = checkDescription( data.description );
  if ( !description.ok ) {
    return description;
  }
  return { ok: true, name, genus: g, description: description.text };
}

/** One sentence, short, no numbers or proper names: the model only has the traits to go on. */
export function checkDescription( raw ) {
  let text = String( raw || "" ).trim().replace( /^["'“]+|["'”]+$/g, "" );
  text = text.replace( /\s*[—–]\s*/g, ", " ).replace( /!/g, "." ).replace( /\s+/g, " " );
  if ( !text ) {
    return { ok: false, error: "The description is empty." };
  }
  const words = text.split( " " );
  if ( words.length > MAX_WORDS ) {
    return { ok: false, error: `The description has ${ words.length } words, at most ${ MAX_WORDS } are allowed.` };
  }
  if ( /\d/.test( text ) ) {
    return { ok: false, error: "The description must not contain numbers." };
  }
  for ( let i = 1; i < words.length; i++ ) {
    const w = words[ i ].replace( /[^A-Za-z]/g, "" );
    if ( w && /^[A-Z]/.test( w ) && !/[.:]$/.test( words[ i - 1 ] ) ) {
      return { ok: false, error: `The description must not contain names (${ w }).` };
    }
  }
  if ( !/[.]$/.test( text ) ) {
    text += ".";
  }
  return { ok: true, text: text[ 0 ].toUpperCase() + text.slice( 1 ) };
}

/** Where a species lives now: its two most common biomes, from tile biome labels. */
export function habitatOf( biomes ) {
  const counts = new Map();
  for ( const b of biomes ) {
    counts.set( b, ( counts.get( b ) || 0 ) + 1 );
  }
  const top = [ ...counts ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 2 ).map( ( [ b ] ) => b.toLowerCase() );
  return top.join( " and " );
}

/** The order species get names in: your lineage, the rival's, then the rest; parents before children. */
export function namingOrder( species ) {
  const rank = ( s ) => s.isPlayer ? 0 : s.isRival ? 1 : s.extinctGen === null ? 2 : 3;
  return species
    .filter( ( s ) => s.named )
    .slice()
    .sort( ( a, b ) => rank( a ) - rank( b ) || a.id - b.id );
}
