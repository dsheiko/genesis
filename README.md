# Genesis

An evolution simulator: you set the starting conditions of life, but you don't design what evolves.

**[Play it in the browser](https://dsheiko.github.io/genesis/)**

You get a random planet, design the genome of one species, and the game adds a few random species of its own. Then you press Run. Each run jumps the world forward a chosen number of generations and shows what changed: climate, terrain, and which species grew, shrank, migrated, split or died out. You can't steer evolution, only set up the start and watch, much like Conway's Game of Life.

The game lasts as long as your lineage survives: your founder species plus every species descended from it.

## Features

- **Hex planet** with biomes, islands and tile fields, drawn as a 2.5D isometric board on canvas.
- **Climate** driven by orbital cycles, volcanic winters and abrupt shifts.
- **Genetics**: loci, genes, chromosomes, codons, mutation, recombination and sexual reproduction, mapped to a phenotype.
- **Ecology**: survival checks with logged causes, food reach, predation and a fitness score.
- **Speciation** and a lineage tree, with history snapshots you can branch from.
- **Procedural creature figures** generated from genes, not hand-drawn sprites.
- **Optional AI rival** that designs a competing species, running locally on Chrome's built-in model.

Everything runs client-side. The simulation is plain JS in a Web Worker, with no server, no build step and no runtime dependencies outside [vendor/](vendor/).

## AI rival in Chrome

The rival uses Chrome's built-in model (Prompt API, `LanguageModel`, Gemini Nano), so nothing leaves your machine. Without the Prompt API the Rival toggle stays hidden and the game plays without a rival. With the model on the device, the run screen also shows a generated pseudo-Latin species name and a one-line description.

The toggle shows when Chrome reports the model as available or downloadable. If it still has to be downloaded, turning the toggle on starts the download (Chrome only allows that from a click) and the status line shows its progress. A design takes a few seconds once the model is on the device.

Requirements, as of Chrome 148: desktop Chrome on Windows 10/11, macOS 13+, Linux or ChromeOS on Chromebook Plus, about 22 GB of free disk and an unmetered connection for the first download. On older versions enable `chrome://flags/#prompt-api-for-gemini-nano`. `chrome://on-device-internals` shows the model state.

[src/ai/rival.js](src/ai/rival.js) holds the rival's prompt, JSON schema, validation and memory of past games. [src/ai/rival-client.js](src/ai/rival-client.js) talks to the model. It sends the schema as `responseConstraint` (without `minimum`/`maximum` if the model refuses them; the validator checks ranges anyway), and when the prompt is too long for Gemini Nano's context it drops the oldest past games from memory.

## Run locally

```sh
git clone https://github.com/dsheiko/genesis.git
cd genesis
npm start        # http://localhost:8080
```

`npm start` is a plain static file server. Any other works too, for example `python3 -m http.server 8080`, from the site root or a subfolder. ES modules and the Web Worker need `http://`, so `file://` doesn't work. The Prompt API needs a secure context: `localhost` or HTTPS.

To host it, push the folder to any static host. The repo has a `.nojekyll` file, so GitHub Pages serves it as is.

## Scripts

| Command | What it does |
| --- | --- |
| `npm start` | Static file server on port 8080 (`PORT`) |
| `npm test` | Unit tests with `node:test` (needs `npm install` for d3-shape) |
| `npm run lint` | ESLint with the project rules |
| `npm run headless -- --gens 1000 --seeds 11,222` | Runs seeds in Node and prints lineage survival, speciation and predators, for tuning |

## Layout

```
src/
├── sim/      pure JS, no DOM: runs in the Web Worker and in Node
│   ├── rng.js        seeded PRNG and noise
│   ├── planet.js     hex board, tile fields, biomes, islands
│   ├── climate.js    orbital cycles, volcanic winters, abrupt shifts
│   ├── genome.js     loci, genes, chromosomes, recombination, mutation, codons, phenotype
│   ├── ecology.js    survival checks, food reach, predation odds, Fit score
│   ├── species.js    names, random species, speciation
│   ├── world.js      world setup and one generation
│   ├── run.js        N generations, run report, board views, experiments
│   ├── host.js       history snapshots and branching
│   └── worker.js     Web Worker entry
├── ai/       the optional AI rival: prompt, validation, memory (rival.js), Prompt API calls (rival-client.js)
├── board/    2.5D isometric canvas; procedural figures (phenotype.js: genes → anatomy, figure.js: anatomy → drawing)
└── ui/       start screen, run screen, report, cards, tree, portraits
vendor/       d3-shape and d3-path ES modules, ISC license
scripts/      static server and headless runner
test/         unit tests
```

## Status

Playable. In: the world, climate, your species with all genes, survival checks with logged causes, runs and reports, history and branching, random species, predation, sexual reproduction, speciation, the tree, the end condition, experiment metrics, the AI rival and generated species names. Not started: field notes and seed sharing.
