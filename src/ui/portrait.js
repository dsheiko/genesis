/**
 * Portrait slots: the procedural figure (board/figure.js), the same one used everywhere else.
 */
import { figureCanvas } from "../board/figure.js";
import { esc, copyFrom } from "./dom.js";
import { animalPrompt } from "./prompt.js";

/**
 * A portrait slot: one canvas filling the host.
 * opts: color (the figure's), figure (figureCanvas opts), tag (a caption in the corner),
 * prompt (animalPrompt opts: adds a button that copies an image-model prompt for the genes shown)
 */
export function portraitSlot( host, opts ) {
  const o = opts || {};
  host.classList.add( "portrait" );
  host.innerHTML = `<canvas class="inset"></canvas>${ o.tag ? `<span class="tag">${ esc( o.tag ) }</span>` : "" }` +
    ( o.prompt ? `<button class="copy-prompt" type="button" title="Copy a text prompt for this figure, to paste into Gemini, ChatGPT or another image model">⧉ Copy AI prompt</button>` : "" );
  const canvas = host.querySelector( "canvas" );
  let shown = null;
  if ( o.prompt ) {
    host.querySelector( ".copy-prompt" ).addEventListener( "click", ( e ) => copyFrom( e.currentTarget, () => animalPrompt( shown, o.prompt ) ) );
  }

  return {
    /** Draws these genes. Callers may pass seed and ancestor too; they're unused. */
    set( genes ) {
      shown = genes;
      figureCanvas( canvas, genes, o.color || null, Object.assign( { zoom: 1.1, plinth: true }, o.figure ) );
    },
  };
}
