import { here } from "../i18n/phrases";
import type { Campaign } from "../types";

interface DonationCardProps {
  campaign: Campaign;
  compact?: boolean;
}

export function DonationCard({ campaign, compact = false }: DonationCardProps) {
  const upiLink = campaign.donationUpiId
    ? `upi://pay?pa=${encodeURIComponent(campaign.donationUpiId)}&pn=${encodeURIComponent(campaign.title)}&cu=INR`
    : "";

  return (
    <div className={compact ? "donation-card compact-donation" : "donation-card"}>
      <span className="eyebrow">{here("Support the campaign")}</span>
      <strong>{campaign.donationCaption || here("Voluntary contribution")}</strong>
      <div className="button-row">
        {campaign.donationAllowOneTime && <span className="status-pill">{here("One-time")}</span>}
        {campaign.donationAllowRecurring && <span className="status-pill">{here("Recurring pledge")}</span>}
      </div>
      {campaign.donationQrImage && (
        <img className="donation-qr" alt={here("Donation UPI QR")} src={campaign.donationQrImage} />
      )}
      {campaign.donationUpiId && (
        <a className="secondary-link-button" href={upiLink}>
          {here("Pay via UPI:")}{" "}{campaign.donationUpiId}
        </a>
      )}
      {campaign.donationPaymentDetails && <p>{campaign.donationPaymentDetails}</p>}
    </div>
  );
}
