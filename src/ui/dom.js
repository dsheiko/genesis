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

/** Puts text on the clipboard. Falls back to a hidden textarea where the Clipboard API is missing (plain http). */
export async function copyText( text ) {
  if ( navigator.clipboard && window.isSecureContext ) {
    await navigator.clipboard.writeText( text );
    return;
  }
  const ta = document.createElement( "textarea" );
  ta.value = text;
  ta.setAttribute( "readonly", "" );
  ta.style.cssText = "position:fixed;top:-1000px;opacity:0";
  document.body.appendChild( ta );
  ta.select();
  const ok = document.execCommand( "copy" );
  ta.remove();
  if ( !ok ) {
    throw new Error( "copy refused" );
  }
}

/** Copies getText() and flashes the result on the button: "✓ Copied" or "Copy failed", then its own label again. */
export async function copyFrom( btn, getText ) {
  const label = btn.dataset.label || ( btn.dataset.label = btn.textContent );
  try {
    await copyText( getText() );
    btn.textContent = "✓ Copied";
  } catch ( err ) {
    console.warn( "Copy failed", err );
    btn.textContent = "Copy failed";
  }
  btn.classList.add( "on" );
  clearTimeout( btn.resetTimer );
  btn.resetTimer = setTimeout( () => {
    btn.textContent = label;
    btn.classList.remove( "on" );
  }, 1600 );
}
