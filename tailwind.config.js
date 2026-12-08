/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Strictly achromatic neutral greys so UI chrome never biases colour perception
        lr: {
          canvas: '#161616',
          panel: '#1e1e1e',
          surface: '#262626',
          elevated: '#2f2f2f',
          border: '#3a3a3a',
          muted: '#8c8c8c',
          text: '#e0e0e0',
          accent: '#4a90d9',
          accentHover: '#5aa0e9',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
    },
  },
  plugins: [],
};
