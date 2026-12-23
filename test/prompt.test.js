import { test } from "node:test";
import assert from "node:assert/strict";
import { presetGenes, BASE_GENES, GENE_KEYS } from "../src/sim/genome.js";
import { animalPrompt } from "../src/ui/prompt.js";

const genes = ( over ) => Object.assign( {}, BASE_GENES, over );

test( "prompt follows the drawn anatomy", () => {
  assert.match( animalPrompt( presetGenes( "Swimmer" ) ), /flippers/ );
  assert.match( animalPrompt( presetGenes( "Swimmer" ) ), /tail fluke/ );
  assert.match( animalPrompt( presetGenes( "Runner" ) ), /hooves/ );
  assert.match( animalPrompt( presetGenes( "Digger" ) ), /digging claws/ );
  assert.match( animalPrompt( presetGenes( "Armoured grazer" ) ), /armour plates/ );
  assert.match( animalPrompt( presetGenes( "Small hunter" ) ), /fangs/ );
} );

test( "prompt carries the specimen id and habitat", () => {
  const p = animalPrompt( BASE_GENES, { name: "GX-1-A", habitat: "Grassland and cold forest", tempC: -3.4 } );
  assert.match( p, /GX-1-A/ );
  assert.match( p, /natural habitat, grassland and cold forest at about -3 °C/ );
  assert.match( animalPrompt( BASE_GENES ), /plain neutral studio background/ );
} );

test( "prompt has no gaps at the gene extremes", () => {
  for ( const v of [ 0, 100 ] ) {
    const p = animalPrompt( genes( Object.fromEntries( GENE_KEYS.map( ( k ) => [ k, v ] ) ) ) );
    assert.doesNotMatch( p, /undefined|NaN|: \.|, ,|  / );
  }
} );
