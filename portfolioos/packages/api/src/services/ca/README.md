# services/ca/

Chartered Accountant (professional) workspace.

- `caAccess.service.ts` — CA ↔ client grants: who a CA may act for, and how that starts and ends.
- `caProjection.service.ts` — the client books a CA sees.
- `caAudit.service.ts` — audit trail of CA actions.
- `caInviteEmail.service.ts` — inviting a client.

HTTP: `routes/ca.routes.ts` (`ca.controller.ts`, `caAccounting.controller.ts`).

## AIS import (`ais/`)

Added 2026-11-30 at the owner's request, overriding the earlier "AIS/Form 26AS deferred" decision. Form 26AS is **not**
built: it is replaced by Form 168 from Tax Year 2026-27.

- `aisParser.ts` reads the text of an AIS PDF (Parts B1 TDS/TCS, B2 SFT, B3 tax payments, B4 demand/refund). It was
  written **without a real AIS file** (none is public) and is unverified against portal PDFs. It therefore never invents
  a figure: a B1 row gets named amounts only when its number count equals the header's amount columns, otherwise the
  row is kept raw, flagged and left out of totals. The UI says this to the CA. Fixtures in `test/ca` are synthetic.
- When a real redacted AIS is available: add it as a fixture, fix the parser, bump `AIS_PARSER_VERSION`.
- `aisReconcile.ts` compares AIS interest/dividend with the books for the same FY (Decimal only). SFT (B2) is shown as
  information and never reconciled as income.
- Stored per client (`AisStatement`, practice-private RLS via `app_acts_for_client`); the PDF and password are never kept.
  Importing needs the client's `imports` edit right and is audited (`AIS_IMPORTED`).
