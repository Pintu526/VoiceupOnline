export type RoleLocale = "en" | "hi" | "or";

export const roleManagementCopy = {
  en: {
    applicationStatus: "Application status",
    submitted: "Submitted",
    under_review: "Under review",
    more_information_required: "More information required",
    approved: "Approved",
    rejected: "Rejected",
    withdrawn: "Withdrawn",
    cancelled: "Cancelled",
    expired: "Expired",
    withdraw: "Withdraw application",
    reviewerDecision: "Reviewer decision",
    reason: "Reason",
    approve: "Approve",
    reject: "Reject",
    requestInformation: "Request more information"
  },
  hi: {
    applicationStatus: "आवेदन की स्थिति",
    submitted: "जमा किया गया",
    under_review: "समीक्षा में",
    more_information_required: "अधिक जानकारी आवश्यक",
    approved: "स्वीकृत",
    rejected: "अस्वीकृत",
    withdrawn: "वापस लिया गया",
    cancelled: "रद्द किया गया",
    expired: "समय समाप्त",
    withdraw: "आवेदन वापस लें",
    reviewerDecision: "समीक्षक का निर्णय",
    reason: "कारण",
    approve: "स्वीकृत करें",
    reject: "अस्वीकृत करें",
    requestInformation: "अधिक जानकारी माँगें"
  },
  or: {
    applicationStatus: "ଆବେଦନର ସ୍ଥିତି",
    submitted: "ଦାଖଲ ହୋଇଛି",
    under_review: "ସମୀକ୍ଷାଧୀନ",
    more_information_required: "ଅଧିକ ସୂଚନା ଆବଶ୍ୟକ",
    approved: "ଅନୁମୋଦିତ",
    rejected: "ପ୍ରତ୍ୟାଖ୍ୟାନ",
    withdrawn: "ପ୍ରତ୍ୟାହୃତ",
    cancelled: "ବାତିଲ",
    expired: "ମିଆଦ ଶେଷ",
    withdraw: "ଆବେଦନ ପ୍ରତ୍ୟାହାର କରନ୍ତୁ",
    reviewerDecision: "ସମୀକ୍ଷକଙ୍କ ନିଷ୍ପତ୍ତି",
    reason: "କାରଣ",
    approve: "ଅନୁମୋଦନ କରନ୍ତୁ",
    reject: "ପ୍ରତ୍ୟାଖ୍ୟାନ କରନ୍ତୁ",
    requestInformation: "ଅଧିକ ସୂଚନା ମାଗନ୍ତୁ"
  }
} as const;

export function getRoleManagementCopy(locale: RoleLocale) {
  return roleManagementCopy[locale];
}
