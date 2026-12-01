/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Cobalt: actions and the app's own voice
        brand: {
          50: '#EEF0FF',
          100: '#E0E3FF',
          200: '#C5CAFF',
          300: '#A0A8FF',
          400: '#7480FA',
          500: '#5563F7',
          600: '#3D4BF0',
          700: '#2F3BD0',
          800: '#2830A6',
          900: '#1E2477',
        },
        // Ink: sidebar, headings
        ink: {
          600: '#3A3F66',
          700: '#2A2E50',
          800: '#1C1F3B',
          900: '#12142B',
        },
        paper: '#F6F7FB',
      },
      fontFamily: {
        sans: ['"Instrument Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      fontSize: {
        // Large condensed money figures
        figure: ['clamp(2.75rem, 6vw, 4.5rem)', { lineHeight: '1', letterSpacing: '-0.02em' }],
      },
      boxShadow: {
        lift: '0 1px 2px rgba(18,20,43,0.04), 0 8px 24px -12px rgba(18,20,43,0.12)',
      },
    },
  },
  plugins: [],
};
