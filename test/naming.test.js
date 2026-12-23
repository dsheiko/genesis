import { test } from "node:test";
import assert from "node:assert/strict";
import { validateName, checkDescription, namePrompt, nameSchema, habitatOf, namingOrder } from "../src/ai/naming.js";

const answer = ( over = {} ) => JSON.stringify( { genus: "Lasiopus", epithet: "borealis", description: "A small furred walker of the cold northern grasslands.", ...over } );

test( "a valid answer gives a binomial and a description", () => {
  const res = validateName( answer() );
  assert.ok( res.ok, res.error );
  assert.equal( res.name, "Lasiopus borealis" );
  assert.equal( res.genus, "Lasiopus" );
  assert.equal( res.description, "A small furred walker of the cold northern grasslands." );
} );

test( "a daughter species keeps its parent's genus", () => {
  const res = validateName( JSON.stringify( { epithet: "Palustris", description: "a marsh walker" } ), "Lasiopus" );
  assert.ok( res.ok, res.error );
  assert.equal( res.name, "Lasiopus palustris" );
  assert.equal( res.description, "A marsh walker." );
} );

test( "bad names are rejected with a reason", () => {
  assert.equal( validateName( "not json" ).ok, false );
  assert.match( validateName( answer( { genus: "lasiopus" } ) ).error, /genus/ );
  assert.match( validateName( answer( { genus: "Lasio pus" } ) ).error, /genus/ );
  assert.match( validateName( answer( { epithet: "bo" } ) ).error, /epithet/ );
  assert.match( validateName( answer( { epithet: "north-born" } ) ).error, /epithet/ );
  assert.match( validateName( answer(), null, new Set( [ "Lasiopus borealis" ] ) ).error, /already used/ );
} );

test( "descriptions with numbers, names or too many words are rejected", () => {
  assert.match( checkDescription( "Lives in 3 biomes." ).error, /numbers/ );
  assert.match( checkDescription( "A runner found near Lake Ares." ).error, /names/ );
  assert.match( checkDescription( Array( 25 ).fill( "word" ).join( " " ) ).error, /words/ );
  assert.equal( checkDescription( "" ).ok, false );
} );

test( "descriptions are cleaned up", () => {
  assert.equal( checkDescription( "\"A runner — fast and lean!\"" ).text, "A runner, fast and lean." );
  assert.equal( checkDescription( "Armoured. Grazes the dunes." ).text, "Armoured. Grazes the dunes." );
} );

test( "the prompt carries traits, habitat, the parent's genus and names in use", () => {
  const p = namePrompt( { words: "small, burrower, plant eater", role: "small grazer", habitat: "desert" }, "Fossomys", [ "Fossomys aridus" ] );
  assert.match( p, /burrower/ );
  assert.match( p, /Habitat: desert/ );
  assert.match( p, /genus Fossomys/ );
  assert.match( p, /Fossomys aridus/ );
  assert.deepEqual( nameSchema( true ).required, [ "epithet", "description" ] );
  assert.deepEqual( nameSchema( false ).required, [ "genus", "epithet", "description" ] );
} );

test( "habitat is the two most common biomes", () => {
  assert.equal( habitatOf( [ "Desert", "Grassland", "Desert", "Forest", "Grassland", "Desert" ] ), "desert and grassland" );
  assert.equal( habitatOf( [ "Tundra" ] ), "tundra" );
} );

test( "naming order: your lineage, the rival's, living others, extinct; unnamed skipped", () => {
  const sp = ( id, over ) => ( { id, named: true, isPlayer: false, isRival: false, extinctGen: null, ...over } );
  const order = namingOrder( [
    sp( 0, { isPlayer: true, named: false } ),
    sp( 1, { extinctGen: 40 } ),
    sp( 2, {} ),
    sp( 3, { isRival: true } ),
    sp( 4, { isPlayer: true } ),
  ] ).map( ( s ) => s.id );
  assert.deepEqual( order, [ 4, 3, 2, 1 ] );
} );
