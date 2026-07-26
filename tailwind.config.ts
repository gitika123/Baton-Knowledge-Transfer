import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        accent: {
          DEFAULT: "#14E5C5",
          soft: "#0fa88f",
        },
        bg: {
          base: "#0a0e14",
          panel: "#121821",
          elevated: "#1a2230",
        },
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      keyframes: {
        "glow-in": {
          "0%": { boxShadow: "0 0 0 0 rgba(20,229,197,0.0)" },
          "50%": { boxShadow: "0 0 24px 4px rgba(20,229,197,0.55)" },
          "100%": { boxShadow: "0 0 0 0 rgba(20,229,197,0.0)" },
        },
      },
      animation: { "glow-in": "glow-in 1.2s ease-out" },
    },
  },
  plugins: [],
};
export default config;
