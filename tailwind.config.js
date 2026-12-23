/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './app/**/*.{js,ts,jsx,tsx}',
    './components/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        // Web & SEO brand, as in the redesign
        ink: { DEFAULT: '#14215C', deep: '#0B1440', soft: '#2C376B', muted: '#4A5480', faint: '#5F6990' },
        paper: '#F3F5FA',
        line: { DEFAULT: '#DCE1EF', strong: '#C9D0E4', row: '#E6EAF4', field: '#7D88AE', button: '#A9B2D0' },
        lime: '#99FF00',
        cyan: { brand: '#00CCFF', focus: '#00A3D9' },
        magenta: '#FF00FF',
        bad: '#9A2A0B',
        good: '#22650A',
        hero: { text: '#D3DAF5', soft: '#C3CCEE', rule: '#3A4A94' },
      },
      fontFamily: {
        display: ['Archivo', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'system-ui', '"Noto Sans Georgian"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
    },
  },
  plugins: [],
};
