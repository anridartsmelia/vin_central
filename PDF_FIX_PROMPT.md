The PDF you generated ("VIN Intelligence Platform - Architecture Doc.pdf") is 12 pages, over
the 6–11 page target. Content, structure, and diagrams are all correct and should NOT change —
this is purely a layout/pagination fix.

The problem: two sections have a small fragment of content spilling onto their own new page,
leaving that page almost entirely blank, which is what's pushing the page count over budget.

1. **Section 02 (High-Level System Architecture):** the "Each component's role" paragraph
   list (Next.js frontend, NestJS backend API, RabbitMQ, Python workers, PostgreSQL, MinIO,
   AI Service, plus the closing "Everything is deployed on-premises..." paragraph) currently
   has its last ~4 lines spilling onto a new page by themselves. Keep this entire paragraph
   list on the same page as the architecture diagram above it — reduce spacing/margins around
   the diagram box and the paragraph list as needed so it all fits together, or reduce the
   diagram's vertical padding slightly if that's what's needed to make room.

2. **Section 05 (AI Assistant Architecture):** the "DESIGN PRINCIPLE — CITE EVERYTHING"
   callout box currently splits across two pages — its last 3 lines land alone on a new page.
   Keep this callout box intact as a single unbroken block on one page, directly below the
   report_json field table above it. Tighten spacing elsewhere on that page if needed so the
   whole box fits without splitting.

General instruction: apply proper widow/orphan avoidance throughout — no paragraph, table, or
callout box should ever have only its last few lines pushed onto a new page by itself. If a
block doesn't fully fit at the bottom of a page, move the ENTIRE block to the next page rather
than splitting it, and tighten surrounding whitespace to compensate. Do a pass over every
section for this same issue, not just the two called out above.

Everything else — the color palette, diagrams, tables, section numbering, and all written
content — should remain exactly as it is. Re-render the full PDF and confirm it lands at 11
pages or fewer.
