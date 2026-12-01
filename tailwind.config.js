import defaults from 'tailwindcss/colors';

/** @type {import('tailwindcss').Config} */

// Theme colours are CSS variables (space-separated RGB) defined in src/index.css for
// light and dark; switching data-app-theme re-colours every utility at once.
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;
const scale = (name, steps) => Object.fromEntries(steps.map((s) => [s, v(`${name}-${s}`)]));
// Status colours: keep Tailwind's mid shades (dots, solid fills); tints and text shades flip in dark mode.
const status = (name) => ({ ...defaults[name], ...scale(name, [50, 100, 200, 700, 800, 900]) });

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: scale('brand', [50, 100, 200, 300, 400, 500, 600, 700, 800, 900]),
        ink: scale('ink', [600, 700, 800, 900]),
        slate: scale('slate', [50, 100, 200, 300, 400, 500, 600, 700, 800, 900]),
        emerald: status('emerald'),
        rose: status('rose'),
        amber: status('amber'),
        violet: status('violet'),
        orange: status('orange'),
        sky: status('sky'),
        paper: v('paper'),
        // Cards, inputs, menus
        surface: v('surface'),
        // Sidebar and other dark chrome (dark in both themes)
        chrome: v('chrome'),
        // "Not yet due" in the receivables aging view
        current: v('current'),
      },
      fontFamily: {
        sans: ['"Instrument Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      fontSize: {
        figure: ['clamp(2.75rem, 6vw, 4.5rem)', { lineHeight: '1', letterSpacing: '-0.02em' }],
      },
      boxShadow: {
        lift: '0 1px 2px rgba(18,20,43,0.04), 0 8px 24px -12px rgba(18,20,43,0.12)',
      },
    },
  },
  plugins: [],
};
