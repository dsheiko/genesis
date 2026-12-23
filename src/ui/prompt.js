/**
 * Text prompt for an image model (Gemini, ChatGPT, Midjourney...) that describes the specimen.
 * It reads the same phenotype the procedural figure draws (board/phenotype.js), so the
 * description follows the canvas: a flipper in the preview is a flipper in the prompt.
 * Pure: no DOM, so tests can call it.
 */
import { createPhenotype } from "../board/phenotype.js";

const PLAN = {
  swimmer: "semi-aquatic swimmer",
  burrower: "burrowing digger",
  climber: "tree-climbing animal",
  runner: "fast cursorial runner",
  armoured: "heavily armoured grazer",
  generalist: "generalist ground-dweller",
};

const FOOT = {
  paw: "padded paws",
  flipper: "broad flippers",
  hand: "grasping hands with opposable digits",
  hoof: "hooves",
};

const TAIL = {
  thin: "a thin tail",
  fluke: "a flattened horizontal tail fluke",
  curl: "a prehensile tail curled at the tip",
  club: "a heavy bony tail club",
  brush: "a bushy brush tail",
};

/** Picks the first label whose threshold v reaches, from the highest down. */
function band( v, steps ) {
  for ( const [ min, label ] of steps ) {
    if ( v >= min ) {
      return label;
    }
  }
  return "";
}

/** "a, b and c" */
function list( items ) {
  const xs = items.filter( Boolean );
  if ( xs.length < 2 ) {
    return xs[ 0 ] || "";
  }
  return `${ xs.slice( 0, -1 ).join( ", " ) } and ${ xs[ xs.length - 1 ] }`;
}

function sizeWord( g ) {
  return band( g.size, [ [ 80, "large, bear-sized" ], [ 60, "medium-large, wolf-sized" ], [ 40, "medium, fox-sized" ], [ 20, "small, cat-sized" ], [ 0, "tiny, rat-sized" ] ] );
}

function bodyText( ph ) {
  const b = ph.body;
  const ratio = b.length / b.height;
  const parts = [ ratio > 2.3 ? "a long, low body" : ratio < 1.9 ? "a short, deep, barrel-shaped body" : "a compact body" ];
  if ( b.taper > 0.5 ) {
    parts.push( "streamlined and tapering towards the tail" );
  }
  if ( b.shoulder > 0.5 ) {
    parts.push( "powerful, raised shoulders" );
  }
  if ( b.hump > 0.4 ) {
    parts.push( b.hump > 0.75 ? "a big fat-storage hump on the back" : "a low fatty hump on the back" );
  }
  if ( b.sag > 0.4 ) {
    parts.push( "a heavy, sagging belly" );
  } else if ( b.tuck > 0.4 ) {
    parts.push( "a lean, tucked-up waist like a greyhound" );
  }
  if ( b.chest > 0.25 ) {
    parts.push( "a deep, broad chest" );
  } else if ( b.chest < -0.15 ) {
    parts.push( "a shallow chest" );
  }
  return list( parts );
}

function limbText( ph ) {
  const l = ph.legs;
  const len = l.length > 9 ? "long" : l.length < 4.5 ? "short" : "medium-length";
  const build = l.width > 2.6 ? "thick, sturdy" : l.width < 1.6 ? "slender" : "";
  const parts = [ `${ [ len, build ].filter( Boolean ).join( ", " ) } legs with ${ FOOT[ l.foot ] }` ];
  if ( l.front > 1.3 ) {
    parts.push( "front limbs noticeably heavier than the hind limbs" );
  }
  if ( l.foot !== "flipper" && l.foot !== "hoof" ) {
    const claw = Math.max( l.claws, l.digClaw / 2 );
    if ( claw > 0.6 ) {
      parts.push( "long, curved digging claws" );
    } else if ( claw > 0.3 ) {
      parts.push( "visible claws" );
    }
  }
  if ( l.web > 0.3 && l.foot !== "flipper" ) {
    parts.push( "webbing between the toes" );
  }
  return list( parts );
}

function headText( ph ) {
  const h = ph.head;
  const parts = [];
  parts.push( h.snout > 3.8 ? "a long, narrow snout" : h.snout < 2.2 ? "a short, blunt muzzle" : "a medium muzzle" );
  if ( h.fangs > 0.5 ) {
    parts.push( "prominent fangs" );
  } else if ( h.fangs > 0.15 ) {
    parts.push( "small canine teeth" );
  } else {
    parts.push( "flat grinding teeth of a plant eater" );
  }
  if ( h.ear < 0.8 ) {
    parts.push( "tiny ears set flush with the head" );
  } else {
    const size = h.ear > 2.6 ? "very large" : h.ear > 1.6 ? "large" : "small";
    parts.push( `${ size } ${ h.earRound > 0.5 ? "rounded" : "pointed" } ears` );
  }
  parts.push( h.eye > 1.15 ? "large, alert eyes" : h.eye < 0.8 ? "small eyes" : "medium eyes" );
  if ( h.brow > 0.5 ) {
    parts.push( "a heavy brow ridge" );
  }
  if ( h.whiskers > 0.5 ) {
    parts.push( "long sensory whiskers" );
  }
  const neck = ph.neck;
  const neckWord = neck.length > 2.5 ? "a long neck" : neck.length < 0.8 ? "almost no neck" : "a short neck";
  const carriage = neck.lift > 0.8 ? "head carried high" : neck.lift < -0.8 || neck.drop > 0.15 ? "head carried low" : "";
  return `${ list( parts ) }; ${ [ neckWord, carriage ].filter( Boolean ).join( ", " ) }`;
}

function surfaceText( ph, g ) {
  const s = ph.surface;
  const parts = [];
  if ( s.fur > 0.6 ) {
    parts.push( "a thick, shaggy coat of fur" );
  } else if ( s.fur > 0.2 ) {
    parts.push( "a dense medium coat of fur" );
  } else if ( s.fringe > 0.35 ) {
    parts.push( "short fur with a fringe of longer hair along the back and belly" );
  } else {
    parts.push( "very short fur, almost bare skin" );
  }
  if ( s.plates > 0.5 ) {
    parts.push( "overlapping bony armour plates along the back and flanks" );
  } else if ( s.plates > 0.2 ) {
    parts.push( "a row of small bony scutes along the spine" );
  }
  if ( s.dorsalFin > 0.3 ) {
    parts.push( "a dorsal fin on the back" );
  }
  if ( g.brood > 60 ) {
    parts.push( "a row of visible teats along the belly" );
  }
  return list( parts );
}

function colourText( ph ) {
  const s = ph.surface;
  const base = ph.color === "#a0563b" ? "rusty reddish-brown" : "tawny sandy-brown";
  const parts = [ s.dry > 0.6 ? `${ base } with a pale, dusty desert tint and flaky dry skin patches` : base ];
  if ( s.pattern ) {
    const strength = s.patternStrength > 0.6 ? "bold" : s.patternStrength > 0.3 ? "clear" : "faint";
    parts.push( `${ strength } darker camouflage ${ s.pattern }` );
  }
  return parts.join( ", overlaid with " );
}

function lifeText( g ) {
  const diet = g.diet > 55 ? "a predator" : g.diet > 40 ? "an omnivore" : "a herbivore";
  const pace = g.metab > 65 ? "alert and energetic" : g.metab < 35 ? "slow and placid" : "calm but watchful";
  return `It is ${ diet }, ${ pace }.`;
}

/**
 * The prompt for these genes.
 * opts: name (specimen id or species name), habitat (a biome label or phrase such as
 * "grassland and forest"), tempC (its temperature)
 */
export function animalPrompt( genes, opts = {} ) {
  const g = genes;
  const ph = createPhenotype( g );
  const habitat = opts.habitat
    ? `Setting: its natural habitat, ${ opts.habitat.toLowerCase() }${ Number.isFinite( opts.tempC ) ? ` at about ${ Math.round( opts.tempC ) } °C` : "" }, softly out of focus so the animal stays the subject.`
    : "Setting: plain neutral studio background.";

  return [
    `Create a realistic natural-history illustration of a fictional mammal-like animal${ opts.name ? ` (${ opts.name })` : "" }. It is not any real species, so do not copy an existing animal.`,
    "",
    `Body plan: a ${ sizeWord( g ) } ${ PLAN[ ph.archetype ] || "animal" } on four legs.`,
    `Body: ${ bodyText( ph ) }.`,
    `Limbs: ${ limbText( ph ) }.`,
    `Tail: ${ TAIL[ ph.tail.kind ] }, ${ ph.tail.length > 10 ? "long" : ph.tail.length < 5 ? "short" : "medium length" }.`,
    `Head: ${ headText( ph ) }.`,
    `Skin and coat: ${ surfaceText( ph, g ) }.`,
    `Colouring: ${ colourText( ph ) }.`,
    lifeText( g ),
    "",
    `Composition: full body in strict side view facing right, whole animal in frame, ${ ph.archetype === "swimmer" ? "resting at the water's edge" : "standing on the ground" }, anatomically plausible.`,
    habitat,
    "Style: detailed scientific field-guide painting, soft natural light. No text, labels, watermarks or humans.",
  ].join( "\n" );
}
