// The Next.js, React and Babel parts are left out:
// this project is plain ES modules with no JSX, so the default parser is enough.
import spacingLiterals from "./.eslint-rules/spacing-literals.mjs";
import requireBlockIf from "./.eslint-rules/require-block-if.mjs";

export default [
  {
    ignores: [
      "**/*.stories.*",
      "**/*.test.*",
      ".eslint-rules/*",
      "node_modules/",
      "dist/",
      "data/",
      "vendor/",
    ],
  },

  {
    files: [ "**/*.{js,mjs}" ],

    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
    },

    plugins: {
      custom: {
        rules: {
          "space-in-function-parens": spacingLiterals,
          "require-block-if": requireBlockIf,
        },
      },
    },

    rules: {
      // enforce consistent spacing inside function parentheses
      "custom/space-in-function-parens": "error",
      // require block statements for single-line if statements
      "custom/require-block-if": "error",

      // require curly braces for all control statements
      "curly": [ "error", "all" ],

      // enforce double quotes in strings, allow template literals
      "quotes": [ "error", "double", { avoidEscape: true, allowTemplateLiterals: true } ],

      // enforce comma spacing: no space before, one space after
      "comma-spacing": [ "error", { "before": false, "after": true } ],

      // warn on console.log but allow console.warn/error/info
      "no-console": [ "warn", { allow: [ "warn", "error", "info" ] } ],
    },
  },
];
