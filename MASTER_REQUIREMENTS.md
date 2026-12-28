# Master requirements (condensed index)

Source: the "Universal Enterprise WYSIWYG HTML Editor SDK" master prompt supplied by the project owner (32 sections).
This file is a **condensed index**, not a verbatim copy; the original prompt remains the authority. Section numbers below refer to it.

Build scope agreed for this iteration: **Phase 1 (foundation) + Phase 2 (clipboard & tables)** — see IMPLEMENTATION_STATUS.md.
Primary release gate (§6): spreadsheet/Word clipboard -> editable content -> edit -> save -> reload -> portable HTML, with limits reported.
Non-negotiables (§3): never silently drop supported formatting; no execCommand; no unsafe HTML in host DOM; versioned schema; undo/redo consistency; report unsupported content.
