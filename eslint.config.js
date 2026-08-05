import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist', 'tools/factorio-data/archiv']),
  {
    files: ['**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      // Fast-Refresh-Komfortregel, kein Korrektheitsproblem: jede Context-Datei
      // exportiert bewusst Provider UND useX-Hook nebeneinander. Sie deshalb in
      // je zwei Dateien zu zerlegen waere ein Architektur-Umbau ohne Gegenwert;
      // die Meldung bleibt als Warnung sichtbar, blockiert aber nicht das
      // Lint-Gate (npm run lint, s. tools/README.md).
      'react-refresh/only-export-components': 'warn',
    },
  },
  {
    // Node-Werkzeuge: laufen nicht im Browser, brauchen process/__dirname etc.
    files: ['tools/**/*.{js,mjs}', 'scripts/**/*.{js,mjs}', '*.config.js'],
    languageOptions: { globals: globals.node },
  },
])
