# Recall summary browser verification

**Scope:** Production `/traceability`; browser-local auth, access, and search fixtures only. No database writes or permission grants.

## Results

- Task 5 — Traceability / Recall displays as the current step. Navigation from Production to Traceability works.
- Direct raw-lot, batch, and finished-lot searches resolved; Ingredient Tracing rendered the RAW-77 → BATCH-88 → finished-lot graph.
- A three-match search offered raw, batch, and finished-lot choices. Selecting FIN-99 changed the report identity correctly. Editing the search draft without submitting preserved the resolved BATCH-88 report identity.
- Duplicate FIN-99 links appeared once in the report. The unlinked ROOT-ONLY finished lot was retained with the “No linked batches” warning. Missing and unavailable FIN-MISS fields, source warnings, and restricted-scope notices were carried into the report.
- CSV download contained the selected identity, scope, warnings, one FIN-99 row, explicit missing values, and `12 cases`. Formula-like customer `=2+3` was exported as `'=2+3`.
- Keyboard Shift+Tab stayed inside the dialog; Escape closed it and returned focus to Generate Recall Report. Print invoked `window.print`.
- A 70-row report produced a 3-page A4 PDF. `pdftotext` confirmed the final LOT-070 row and `LOT-070: Terminal warning appears after all rows.` are present. Print output displayed the report rather than application navigation/modal chrome.
- At 390px, document/body widths were 375px (no horizontal overflow); the report dialog was vertically scrollable. During a pending SLOW-OLD request, old results were absent; BATCH-88 remained after the stale request was released. A 500 error likewise removed old results and the report action.
- A browser-local 403 changed the access version from 1 to 3; the access refresh remounted Traceability with an empty input and no prior results/report. A separate version-2 reload also cleared state.

## Evidence and limitations

Browser observations: `ht0aji` (Task 5), `icvzcj` (recall rows/warnings), `3vte69` (keyboard dismissal/focus return), `o1398n` (Ingredient Tracing), `e3vxme` (unlinked root), `vgixvd` (restricted scope), `ywdcg6` (search error), `mbkj0t` (narrow report), `jkhbjc` (70-row report), and `mjx8s8` (cleared state after access-version change). The generated PDF was inspected separately with `pdfinfo` and `pdftotext`; it had 3 pages and included the final row and terminal warning.

The new regression script passed `node --check`, but could not be launched from this workspace because the `playwright` npm package is not installed (`ERR_MODULE_NOT_FOUND`). It is reusable in an environment with Playwright installed, as noted in its run instructions.

The Production route displayed a line-access refusal after the fixture's version refresh; the requested Traceability route remained available. The test used browser-local fixtures and did not validate live production records or real permission changes. The CSV download and browser-print invocation were verified; a real operating-system print dialog was intentionally not opened.
