/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        ink: { 900: '#08090d', 800: '#0d0f16', 700: '#141824', 600: '#1c2130' },
        ember: { 400: '#f7b955', 500: '#f09819', 600: '#d97706' },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      boxShadow: { glow: '0 0 0 1px rgba(247,185,85,0.25), 0 12px 40px -12px rgba(247,185,85,0.35)' },
    },
  },
  plugins: [],
};
