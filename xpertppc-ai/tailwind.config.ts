import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  corePlugins: {
    // Tailwind is installed but intentionally unused for styling: no utility
    // appears anywhere in src/. Styling is the hand-written design system in
    // src/styles/, which carries its own reset in base.css — so preflight
    // stays off rather than competing with it.
    preflight: false,
  },
  theme: {
    extend: {},
  },
  plugins: [],
};

export default config;
