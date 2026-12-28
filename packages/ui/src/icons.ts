/** Toolbar icons: 24×24 stroke paths drawn for this project (no third-party icon font or network fetch). Rendered as a CSS mask so they follow the text colour in every theme. */
const P: Record<string, string> = {
  undo: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3", redo: "m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3",
  bold: "M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z", italic: "M19 4h-9M14 20H5M15 4 9 20", underline: "M7 4v7a5 5 0 0 0 10 0V4M5 21h14", strike: "M16 4H9a3 3 0 0 0-2.8 4M14 12a4 4 0 0 1 0 8H6M4 12h16",
  sup: "m4 19 8-8M12 19 4 11M20 8h-4l3.5-3.5a1.8 1.8 0 0 0-3-2", sub: "m4 5 8 8M12 5l-8 8M20 21h-4l3.5-3.5a1.8 1.8 0 0 0-3-2",
  left: "M21 6H3M15 12H3M17 18H3", center: "M21 6H3M17 12H7M19 18H5", right: "M21 6H3M21 12H9M21 18H7", justify: "M21 6H3M21 12H3M21 18H3",
  outdent: "M21 6H11M21 12H11M21 18H11M7 8l-4 4 4 4", indent: "M21 6H11M21 12H11M21 18H11M3 8l4 4-4 4",
  hr: "M5 12h14M8 6h8M8 18h8", quote: "M3 21c3 0 7-1 7-8V5H4v6h4M14 21c3 0 7-1 7-8V5h-6v6h4", clear: "M4 7V4h16v3M9 20h6M12 4v10M3 3l18 18",
  ul: "M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01", ol: "M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M4 14h2l-2 2h2",
  link: "M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.2 1.2M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7L12.7 18",
  image: "M4 5h16v14H4zM8 11l2.5 3 2-2.5L16 16M8.5 9.5h.01", table: "M4 5h16v14H4zM4 10h16M4 15h16M10 5v14M15 5v14",
  fullscreen: "M8 4H4v4M16 4h4v4M8 20H4v-4M16 20h4v-4", source: "m8 8-4 4 4 4M16 8l4 4-4 4",
  color: "M5 19h14M8 15l4-10 4 10M9.2 12h5.6", highlight: "M4 20h6l9-9-4-4-9 9zM13 7l4 4",
};
export const hasIcon = (id: string) => id in P;
export const iconUrl = (id: string): string => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><path d='${P[id]}'/></svg>`)}")`;
