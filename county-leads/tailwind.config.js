/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/client/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        pine: "#1f3d34",
        pine2: "#2f5c4a",
        paper: "#f4efe4",
        ink: "#1c2421",
        rust: "#8c3418",
        mustard: "#8a6410",
        card: "#fffaf2",
      },
      fontFamily: {
        serif: ["Iowan Old Style", "Palatino Linotype", "Palatino", "Georgia", "serif"],
        sans: ["Avenir Next", "Segoe UI", "Helvetica Neue", "Arial", "sans-serif"],
      },
    },
  },
  plugins: [],
};
