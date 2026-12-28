import type { Removal } from "@dev-usma-07/sanitization";

export type SourceId =
  | "word-desktop" | "word-online" | "excel-desktop" | "excel-online" | "google-docs" | "google-sheets" | "outlook" | "gmail"
  | "powerpoint" | "libreoffice" | "website" | "other-editor" | "internal" | "plain-text" | "unknown";

export type PasteMode = "keep-source" | "match-destination" | "plain-text" | "values-only" | "as-table" | "no-links";
/** Modes named in the requirements but not yet implemented. */
export const UNIMPLEMENTED_PASTE_MODES = ["formatting-only", "as-image", "sanitized-html-source"] as const;

export type ClipboardPayload = {
  html: string | null; text: string | null; rtf: string | null;
  files: { name: string; type: string; size: number; file?: File }[];
  types: string[];
};

export type Note = { category: string; detail: string };
export type FidelityReport = {
  source: SourceId; confidence: number; mode: PasteMode; mimeTypes: string[];
  /** counts of formatting properties present in the final structure, by category */
  preserved: Record<string, number>;
  normalized: Note[]; unsupported: Note[]; unavailable: Note[]; securityRemoved: Removal[]; warnings: string[];
};

export type ProcessResult =
  | { kind: "html"; html: string; report: FidelityReport }
  | { kind: "text"; text: string; report: FidelityReport }
  | { kind: "none"; report: FidelityReport };
