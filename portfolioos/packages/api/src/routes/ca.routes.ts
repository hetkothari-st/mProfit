import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { requireFeature } from '../middleware/requirePlan.js';
import { asyncHandler } from '../middleware/validate.js';
import { uploadImportFile } from '../middleware/upload.js';
import { rebindUserContext } from '../middleware/rebindUserContext.js';
import {
  listClientsHandler,
  countClientsHandler,
  createManagedClientHandler,
  inviteClientHandler,
  acceptInvitationHandler,
  revokeGrantHandler,
  listMyProfessionalsHandler,
  listMyGrantsHandler,
  inviteProfessionalHandler,
  cancelProfessionalInvitationHandler,
  peekProfessionalInvitationHandler,
  acceptProfessionalInvitationHandler,
  getMyGrantHandler,
  updateMyGrantScopeHandler,
  reinstateGrantHandler,
  previewInviteEmailHandler,
  sendInviteEmailHandler,
  previewMyInviteEmailHandler,
  sendMyInviteEmailHandler,
  listCaActivityHandler,
  listMyAccessActivityHandler,
} from '../controllers/ca.controller.js';
import {
  caListAccountsTree,
  caListAccountsFlat,
  caCreateAccount,
  caUpdateAccount,
  caDeleteAccount,
  caListVouchers,
  caGetVoucher,
  caNextVoucherNo,
  caCreateVoucher,
  caUpdateVoucher,
  caDeleteVoucher,
  caGenerateFromActivity,
  caGetLedger,
  caGetTrialBalance,
  caGetPnL,
  caGetBalanceSheet,
  caCreateTransaction,
  caCorrectTransaction,
  caListTransactions,
  caCreateImport,
  caListImports,
  caListFmv,
  caSetFmv,
  caDeleteFmv,
  caReceiptPdf,
  caReceiptsZip,
  caReceiptsWorkbook,
} from '../controllers/caAccounting.controller.js';
import { requireProfessionalSecondFactor } from '../lib/professionalMfa.js';

/**
 * The CA's own surface: their client list, and those clients' books.
 *
 * Gated by CA_WORKSPACE (PRO_ADVISOR). Everything under `/clients/:clientId`
 * additionally resolves the grant per request — the tier gate says "you may
 * use this feature", the grant says "you may act for this person", and the RLS
 * policies say what you may touch once you do. Three independent gates, none
 * of them standing in for another.
 */
import {
  clientOverviewHandler,
  clientOverviewCsvHandler,
  setClientFilingHandler,
} from '../controllers/caClientList.controller.js';

import {
  listNotesHandler,
  addNoteHandler,
  updateNoteHandler,
  deleteNoteHandler,
  listTasksHandler,
  addTaskHandler,
  updateTaskHandler,
  deleteTaskHandler,
  listMyOpenTasksHandler,
} from '../controllers/caPractice.controller.js';

import {
  listClientRequestsHandler,
  requestDocumentHandler,
  closeRequestHandler,
  listMyDocumentRequestsHandler,
  answerWithUploadHandler,
  answerNotApplicableHandler,
} from '../controllers/caDocumentRequests.controller.js';
import { uploadDocumentFile } from '../middleware/documentUpload.js';
import { listAisHandler, getAisHandler, importAisHandler, deleteAisHandler } from '../controllers/caAis.controller.js';

import {
  getPracticeProfileHandler,
  savePracticeProfileHandler,
  listInvoicesHandler,
  createInvoiceHandler,
  getInvoiceHandler,
  invoicePdfHandler,
  markInvoicePaidHandler,
  cancelInvoiceHandler,
  emailInvoiceHandler,
  billingDefaultsHandler,
} from '../controllers/caInvoice.controller.js';

import {
  listSeatsHandler,
  inviteStaffHandler,
  assignClientHandler,
  unassignClientHandler,
  revokeSeatHandler,
  resendStaffInviteHandler,
  peekStaffInvitationHandler,
  acceptStaffInvitationHandler,
  mySeatsHandler,
} from '../controllers/caFirmSeats.controller.js';

export const caRouter = Router();
caRouter.use(authenticate);
// The client list comes before the gate: every signed-in user's sidebar asks
// it whether to show the workspace at all. It applies the gate itself once
// there is something to show (listClientsHandler).
caRouter.get('/clients', asyncHandler(listClientsHandler));
caRouter.get('/clients/count', asyncHandler(countClientsHandler));
// Two-factor sign-in, used for this session, for anything else in the workspace.
// A seat invitation is accepted before the staff member has opened any
// books; the second factor is required from the first client they open.
caRouter.get('/seats/invite/:token', asyncHandler(peekStaffInvitationHandler));
caRouter.post('/seats/accept', asyncHandler(acceptStaffInvitationHandler));
caRouter.get('/seats/mine', asyncHandler(mySeatsHandler));

caRouter.use(requireProfessionalSecondFactor);

/**
 * The plan gate moved off the whole router and onto the routes that earn it.
 *
 * Acting for a client who INVITED you is free: the account holder is the
 * customer, and their accountant being told to subscribe before they can read
 * the books they were just given would make the invitation worthless. What the
 * advisor plan buys is a practice of your own — onboarding your own clients.
 *
 * Reading a client's books is therefore ungated here and gated by the GRANT,
 * resolved per request by `getCaScope`. Two different questions: "may you use
 * this feature" and "may you act for this person".
 */
const requireAdvisorPlan = requireFeature('CA_WORKSPACE');

// The practice's client list: search, PAN, return status and due dates, export.
caRouter.get('/clients/overview', asyncHandler(clientOverviewHandler));
caRouter.get('/clients/overview.csv', asyncHandler(clientOverviewCsvHandler));
caRouter.put('/clients/:clientId/filings/:fy', asyncHandler(setClientFilingHandler));

// The CA's own notes and to-dos per client (practice-private).
caRouter.get('/tasks', asyncHandler(listMyOpenTasksHandler));
caRouter.get('/clients/:clientId/notes', asyncHandler(listNotesHandler));
caRouter.post('/clients/:clientId/notes', asyncHandler(addNoteHandler));
caRouter.patch('/clients/:clientId/notes/:id', asyncHandler(updateNoteHandler));
caRouter.delete('/clients/:clientId/notes/:id', asyncHandler(deleteNoteHandler));
caRouter.get('/clients/:clientId/tasks', asyncHandler(listTasksHandler));
caRouter.post('/clients/:clientId/tasks', asyncHandler(addTaskHandler));
caRouter.patch('/clients/:clientId/tasks/:id', asyncHandler(updateTaskHandler));
caRouter.delete('/clients/:clientId/tasks/:id', asyncHandler(deleteTaskHandler));

// Documents the CA asks the client for.
caRouter.get('/clients/:clientId/document-requests', asyncHandler(listClientRequestsHandler));
caRouter.post('/clients/:clientId/document-requests', asyncHandler(requestDocumentHandler));
caRouter.post('/clients/:clientId/document-requests/:id/close', asyncHandler(closeRequestHandler));

// Fees and invoices (practice-private).
caRouter.get('/practice-profile', asyncHandler(getPracticeProfileHandler));
caRouter.put('/practice-profile', asyncHandler(savePracticeProfileHandler));
caRouter.get('/invoices', asyncHandler(listInvoicesHandler));
caRouter.post('/invoices', asyncHandler(createInvoiceHandler));
caRouter.get('/invoices/:id', asyncHandler(getInvoiceHandler));
caRouter.get('/invoices/:id/pdf', asyncHandler(invoicePdfHandler));
caRouter.post('/invoices/:id/paid', asyncHandler(markInvoicePaidHandler));
caRouter.post('/invoices/:id/cancel', asyncHandler(cancelInvoiceHandler));
caRouter.post('/invoices/:id/email', asyncHandler(emailInvoiceHandler));
caRouter.get('/clients/:clientId/billing-defaults', asyncHandler(billingDefaultsHandler));

// Firm seats (the CA's own staff). Inviting is part of running a practice,
// so it carries the advisor plan; the rest only touches seats the CA owns.
caRouter.get('/seats', asyncHandler(listSeatsHandler));
caRouter.post('/seats', requireAdvisorPlan, asyncHandler(inviteStaffHandler));
caRouter.post('/seats/:id/clients', asyncHandler(assignClientHandler));
caRouter.delete('/seats/:id/clients/:clientId', asyncHandler(unassignClientHandler));
caRouter.post('/seats/:id/revoke', asyncHandler(revokeSeatHandler));
caRouter.post('/seats/:id/resend', asyncHandler(resendStaffInviteHandler));

// Grants
caRouter.post('/clients', requireAdvisorPlan, asyncHandler(createManagedClientHandler));
// Returns the invitation token to the caller rather than emailing it. Delivery
// is deliberately left to the caller for now: wiring it to the mailer without
// a template, a bounce path and a rate limit would be worse than an explicit
// gap, and the token is useless without the invitee's own login anyway.
caRouter.post('/clients/invite', requireAdvisorPlan, asyncHandler(inviteClientHandler));
// Preview is a POST because it carries the advisor's current edits; it reads
// nothing else and changes nothing.
caRouter.post('/clients/:clientId/invite-email/preview', asyncHandler(previewInviteEmailHandler));
caRouter.post('/clients/:clientId/invite-email/send', asyncHandler(sendInviteEmailHandler));
caRouter.post('/clients/:clientId/revoke', asyncHandler(revokeGrantHandler));
// Only for a SHADOW record the CA keeps themselves — `reinstateGrant` refuses
// when a real client was the one who withdrew.
caRouter.post('/clients/:clientId/reinstate', asyncHandler(reinstateGrantHandler));
caRouter.get('/activity', asyncHandler(listCaActivityHandler));

// A client's books. Every one of these resolves the grant first.
caRouter.get('/clients/:clientId/accounts/tree', asyncHandler(caListAccountsTree));
caRouter.get('/clients/:clientId/accounts/flat', asyncHandler(caListAccountsFlat));
caRouter.post('/clients/:clientId/accounts', asyncHandler(caCreateAccount));
caRouter.patch('/clients/:clientId/accounts/:id', asyncHandler(caUpdateAccount));
caRouter.delete('/clients/:clientId/accounts/:id', asyncHandler(caDeleteAccount));

caRouter.get('/clients/:clientId/vouchers', asyncHandler(caListVouchers));
caRouter.get('/clients/:clientId/vouchers/next-no', asyncHandler(caNextVoucherNo));
caRouter.get('/clients/:clientId/vouchers/:id', asyncHandler(caGetVoucher));
caRouter.post('/clients/:clientId/vouchers', asyncHandler(caCreateVoucher));
caRouter.patch('/clients/:clientId/vouchers/:id', asyncHandler(caUpdateVoucher));
caRouter.delete('/clients/:clientId/vouchers/:id', asyncHandler(caDeleteVoucher));

// Re-derive vouchers from the client's recorded activity. The books tabs do
// this on open; this is for catching up without a reload after the client has
// added something.
caRouter.post('/clients/:clientId/vouchers/generate', asyncHandler(caGenerateFromActivity));

// Receipts for the client's books. Declared before `/vouchers/:id` for the
// same reason as on the client's own router: these names are not voucher ids.
caRouter.get('/clients/:clientId/receipts.zip', asyncHandler(caReceiptsZip));
caRouter.get('/clients/:clientId/receipts.xlsx', asyncHandler(caReceiptsWorkbook));
caRouter.get('/clients/:clientId/vouchers/:id/receipt.pdf', asyncHandler(caReceiptPdf));

// A CA may add a transaction and correct one, but never delete one — there
// is deliberately no DELETE route here and no RLS policy that would satisfy
// it. INSERT used to be forbidden too ("a CA cannot conjure a trade into
// existence"), but `correctTransactionSchema` already lets a CA rewrite
// every economic field on an existing row, so that boundary protected an
// empty ledger, not a real one. See ca-access.test.ts
// ("lets a CA create and correct a client transaction, and records both")
// and the `transaction_ca_insert` migration comment for the full reasoning.
caRouter.get('/clients/:clientId/transactions', asyncHandler(caListTransactions));
caRouter.post('/clients/:clientId/transactions', asyncHandler(caCreateTransaction));
caRouter.patch('/clients/:clientId/transactions/:id', asyncHandler(caCorrectTransaction));

// Statement / contract-note / CAS uploads, scoped to the client. Reuses the
// SAME upload middleware, request body schema, `createImportJob` call and
// parser pipeline the client's own `POST /api/imports` route does — see
// `caCreateImport`. `rebindUserContext` after multer for the same reason
// `imports.routes.ts` needs it: multer's streaming parser can drop the ALS
// store `authenticate` set, which would make `getCaScope` see no caller.
caRouter.get('/clients/:clientId/imports', asyncHandler(caListImports));
caRouter.post(
  '/clients/:clientId/imports',
  uploadImportFile,
  rebindUserContext,
  asyncHandler(caCreateImport),
);

// Annual Information Statement: import the PDF, read it back with its
// reconciliation against the client's books. Practice-private.
caRouter.get('/clients/:clientId/ais', asyncHandler(listAisHandler));
caRouter.post('/clients/:clientId/ais', uploadDocumentFile, rebindUserContext, asyncHandler(importAisHandler));
caRouter.get('/clients/:clientId/ais/:id', asyncHandler(getAisHandler));
caRouter.delete('/clients/:clientId/ais/:id', asyncHandler(deleteAisHandler));

// Section 55(2)(ac) fair market values. PUT is an upsert keyed by ISIN — the
// override either exists for that scrip or it does not, so there is no
// separate create and update to keep in step.
caRouter.get('/clients/:clientId/fmv', asyncHandler(caListFmv));
caRouter.put('/clients/:clientId/fmv/:isin', asyncHandler(caSetFmv));
caRouter.delete('/clients/:clientId/fmv/:isin', asyncHandler(caDeleteFmv));

caRouter.get('/clients/:clientId/ledger', asyncHandler(caGetLedger));
caRouter.get('/clients/:clientId/trial-balance', asyncHandler(caGetTrialBalance));
caRouter.get('/clients/:clientId/pnl', asyncHandler(caGetPnL));
caRouter.get('/clients/:clientId/balance-sheet', asyncHandler(caGetBalanceSheet));

/**
 * The CLIENT's side of the same relationship.
 *
 * Deliberately not behind CA_WORKSPACE: the person whose books these are must
 * always be able to see who has access and take it away, whatever plan they
 * are on and whether or not their CA is cooperative. A revoke button that
 * needed a subscription would not be a revoke button.
 */
export const professionalAccessRouter = Router();
professionalAccessRouter.use(authenticate);
professionalAccessRouter.get('/', asyncHandler(listMyProfessionalsHandler));
// Everything on the Account Access page, invitations nobody has accepted
// included — which is what `/` deliberately omits.
professionalAccessRouter.get('/grants', asyncHandler(listMyGrantsHandler));
professionalAccessRouter.post('/invite', asyncHandler(inviteProfessionalHandler));
professionalAccessRouter.get('/activity', asyncHandler(listMyAccessActivityHandler));
// Documents a professional has asked this account holder for. Before
// '/:clientId', which would otherwise swallow the path.
professionalAccessRouter.get('/document-requests', asyncHandler(listMyDocumentRequestsHandler));
professionalAccessRouter.post(
  '/document-requests/:id/upload',
  uploadDocumentFile,
  rebindUserContext,
  asyncHandler(answerWithUploadHandler),
);
professionalAccessRouter.post('/document-requests/:id/not-applicable', asyncHandler(answerNotApplicableHandler));
// `/invitations/...` is declared before `/:clientId/...` so a token is never
// mistaken for a client id.
professionalAccessRouter.post('/invitations/:token/accept', asyncHandler(acceptInvitationHandler));
professionalAccessRouter.get('/:clientId', asyncHandler(getMyGrantHandler));
professionalAccessRouter.patch('/:clientId/scope', asyncHandler(updateMyGrantScopeHandler));
// Emailing your own invitation to your professional. No professional 2FA
// gate: that protects the professional's access to other people's books, and
// here the sender is granting access to their own. These only ever serve the
// account holder's side of the row (see InviteSender).
professionalAccessRouter.post('/:clientId/invite-email/preview', asyncHandler(previewMyInviteEmailHandler));
professionalAccessRouter.post('/:clientId/invite-email/send', asyncHandler(sendMyInviteEmailHandler));
professionalAccessRouter.post('/:clientId/cancel', asyncHandler(cancelProfessionalInvitationHandler));
professionalAccessRouter.post('/:clientId/revoke', asyncHandler(revokeGrantHandler));
professionalAccessRouter.post('/:clientId/reinstate', asyncHandler(reinstateGrantHandler));

/**
 * The professional's side of a CLIENT-initiated invitation.
 *
 * Its own router because the peek must work signed out — someone who has never
 * heard of this product is being asked to make an account, and "who is asking
 * and for what" has to be answerable before they do. Accepting needs a session,
 * because accepting is what names them on the grant.
 *
 * No plan gate. Acting for a client who invited you is free; the advisor plan
 * is for running a practice of your own.
 */
export const professionalInviteRouter = Router();
professionalInviteRouter.get('/:token', asyncHandler(peekProfessionalInvitationHandler));
professionalInviteRouter.post(
  '/:token/accept',
  authenticate,
  requireProfessionalSecondFactor,
  asyncHandler(acceptProfessionalInvitationHandler),
);
