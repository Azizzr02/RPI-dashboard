/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'Consolas', 'monospace'],
      },
      colors: {
        panel: '#0b2230',
        ink: '#f7fafc',
        grid: '#244657',
        segula: {
          navy: '#164564',
          navyDark: '#06141c',
          navyPanel: '#0b2230',
          navyRaised: '#102f40',
          blue: '#2f7ca6',
          blueLight: '#7fb4ce',
          steel: '#8fa6b5',
          line: '#244657',
          graphite: '#101820',
          graphite2: '#17212a',
          white: '#f7fafc',
          muted: '#b6c5ce',
          red: '#d72638',
          amber: '#d89b24',
          green: '#2e9d68',
          fault: '#b94073',
        },
      },
      boxShadow: {
        instrument: '0 18px 48px rgba(0, 0, 0, 0.34)',
        panel: 'inset 0 1px 0 rgba(255,255,255,0.05), 0 14px 34px rgba(0,0,0,0.28)',
        glow: '0 0 0 1px rgba(127, 180, 206, 0.18)',
      },
    },
  },
  plugins: [],
};
