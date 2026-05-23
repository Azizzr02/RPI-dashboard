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
        panel: '#111827',
        ink: '#e5eefb',
        grid: '#233047',
      },
      boxShadow: {
        instrument: '0 24px 70px rgba(0, 0, 0, 0.35)',
        glow: '0 0 28px rgba(34, 211, 238, 0.18)',
      },
    },
  },
  plugins: [],
};
