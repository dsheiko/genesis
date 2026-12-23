/**
 * Portrait slots: the procedural figure (board/figure.js), the same one used everywhere else.
 */
import { figureCanvas } from "../board/figure.js";
import { esc } from "./dom.js";

/**
 * A portrait slot: one canvas filling the host.
 * opts: color (the figure's), figure (figureCanvas opts), tag (a caption in the corner)
 */
export function portraitSlot( host, opts ) {
  const o = opts || {};
  host.classList.add( "portrait" );
  host.innerHTML = `<canvas class="inset"></canvas>${ o.tag ? `<span class="tag">${ esc( o.tag ) }</span>` : "" }`;
  const canvas = host.querySelector( "canvas" );

  return {
    /** Draws these genes. Callers may pass seed and ancestor too; they're unused. */
    set( genes ) {
      figureCanvas( canvas, genes, o.color || null, Object.assign( { zoom: 1.1, plinth: true }, o.figure ) );
    },
  };
}
