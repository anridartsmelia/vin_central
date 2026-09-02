The PDF you generated ("VIN Intelligence Platform — Master Technical Architecture") needs one
fix in the Section 2 "System-Wide Architecture" diagram. Everything else — structure, other
sections, tables, color scheme, page count — should stay exactly as it is. This is a targeted
diagram-label fix, not a redesign.

The problem: the architecture diagram's AI Service box is currently labeled only
"AI Service (Python + LangChain)." This makes it look vendor-neutral or purely self-hosted,
which contradicts the rest of the document — Section 4 ("AI Strategy — Primary Provider &
Contingency Plan") clearly establishes that **Claude (Anthropic) API is the primary,
default production provider**, with self-hosted (Ollama/vLLM) as a governed fallback. That
strategic fact needs to be visible at the diagram level, not just buried in prose several
pages later.

Fix: update the AI Service box in the Section 2 diagram to read:

"AI Service (Python + LangChain)
Primary: Claude API"

(or equivalent — the key requirement is that "Claude API" appears as a visible label on or
directly under the AI Service box itself, clearly marked as the primary/default provider, not
just described elsewhere). If there's room, you may also add a small secondary note like
"Fallback: self-hosted (Ollama/vLLM)" beneath it, styled less prominently than the primary
label, consistent with how Section 4 distinguishes the primary strategy from the contingency
plan.

Also do a pass over the rest of the document to confirm every other diagram, table, or
reference to the AI Service consistently reflects Claude as the primary provider — do not
leave any other diagram implying the AI layer is purely self-hosted or vendor-neutral.

Re-render the full PDF with only this label/consistency fix applied.
