/** Small DOM helpers shared by the screens. */

export const $ = ( sel, root = document ) => root.querySelector( sel );
export const $$ = ( sel, root = document ) => [ ...root.querySelectorAll( sel ) ];

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" };

/** Escapes text for HTML. Species names are generated, but nothing goes into innerHTML unescaped. */
export function esc( s ) {
  return String( s ).replace( /[&<>"']/g, ( c ) => ESC[ c ] );
}

export function fmt( n ) {
  return Math.round( n ).toLocaleString( "en-US" );
}

/** "+18% ▲", "−4% ▼", "0" */
export function signed( n, unit = "" ) {
  if ( n > 0 ) {
    return `+${ n }${ unit }`;
  }
  if ( n < 0 ) {
    return `−${ -n }${ unit }`;
  }
  return `0${ unit }`;
}
