// What each notice says, in the reader's language. Used by the list on the page and by messages that leave VoiceUp.
import type { Locale } from "../../ui/copy.ts";
import { translateMedia } from "../media/copy.ts";
import { translatePlaces } from "../places/copy.ts";
import { growthNews, translateGrowth } from "../growth/copy.ts";
import { supplyNews, translateSupply } from "../supply/copy.ts";
import { translateTrust, trustNews } from "../trust/copy.ts";
import { customerNews, translateCustomers } from "../customers/copy.ts";
import { insightNews, translateInsight } from "../insight/copy.ts";
import { serviceNews, translateService } from "../services/copy.ts";
import { teamNews, translateTeam } from "../team/copy.ts";
import { leadNews, translateLeads } from "../leads/copy.ts";
import { ruleNews, translateRules } from "../rules/copy.ts";
import { offerNews, translateOffer } from "../offers/copy.ts";
import { translateCommerce, type CommerceKey } from "./copy.ts";

const said = (kind: string, locale: string): string | undefined => ({ media_waiting: translateMedia(locale)("nWaiting"), media_shown: translateMedia(locale)("nShown"), media_refused: translateMedia(locale)("nRefused"), group_waiting: translatePlaces(locale)("nGroup"), group_in: translatePlaces(locale)("nIn"), staff_answer: translatePlaces(locale)("nStaff") } as Record<string, string>)[kind] ?? (offerNews[kind] && translateOffer(locale)(offerNews[kind])) ?? (leadNews[kind] && translateLeads(locale)(leadNews[kind])) ?? (ruleNews[kind] && translateRules(locale)(ruleNews[kind])) ?? (teamNews[kind] && translateTeam(locale)(teamNews[kind])) ?? (customerNews[kind] && translateCustomers(locale)(customerNews[kind])) ?? (insightNews[kind] && translateInsight(locale)(insightNews[kind])) ?? (serviceNews[kind] && translateService(locale)(serviceNews[kind])) ?? (trustNews[kind] && translateTrust(locale)(trustNews[kind])) ?? (supplyNews[kind] && translateSupply(locale)(supplyNews[kind])) ?? (growthNews[kind] && translateGrowth(locale)(growthNews[kind]));
const text = (kind: string): CommerceKey => ({ digital_ready: "nDigital", digital_missing: "nDigitalMissing", rental_out: "nRental", rental_back: "nRental", member_joined: "nMember", member_paid: "nMember", member_due: "nMember", member_ended: "nMember", repeat_held: "nRepeat", help_new: "nHelp", help_answer: "nHelpAnswer", help_solved: "nHelpSolved", question_new: "nGoodsQuestion", question_answer: "nQuestionAnswer", bill_new: "nBill", bill_today: "nBillToday", bill_late: "nBillLate", bill_paid: "nBillPaid", bill_withdrawn: "nBillBack", parcel_sent: "nParcelSent", parcel_out: "nParcelOut", parcel_delivered: "nParcelThere", parcel_failed: "nParcelFailed", parcel_returned: "nParcelBack", record_waiting: "nRecord", record_shown: "nRecordShown", record_hidden: "nRecordHidden", product_approved: "nProduct", product_refused: "nProduct", product_retired: "nProduct", privacy_request: "nPrivacy", privacy_answered: "nPrivacy", connection_paused: "nConnection", stock_low: "nStockLow", stock_expired: "nStockExpired", team_waiting: "nTeamWaiting", team_approved: "nTeamApproved", team_refused: "nTeamRefused", team_ordered: "nTeamOrdered", workflow_order: "nWorkflow", workflow_note: "nWorkflow", workflow_question: "nQuestion", workflow_failed: "nWorkflowFailed", order_placed: "nPlaced", order_accepted: "nAccepted", order_fulfilled: "nFulfilled", order_completed: "nCompleted", order_cancelled: "nCancelled", order_moved: "nMoved", message_received: "nMessage", invoice_issued: "nInvoice" } as Record<string, CommerceKey>)[kind]
  ?? (kind.startsWith("agreement") ? "nAgreement" : kind.startsWith("payment") ? "nPayment" : kind.startsWith("return") ? "nReturn" : kind.startsWith("dispute") ? "nDispute" : kind.startsWith("review") ? "nReview" : kind.startsWith("quotation") ? "nQuotation" : "nNotice");
export const newsText = (kind: string, locale: string): string => said(kind, locale) ?? translateCommerce(locale as Locale)(text(kind));
