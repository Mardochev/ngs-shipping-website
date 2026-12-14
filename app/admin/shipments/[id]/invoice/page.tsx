import { notFound, redirect } from "next/navigation"
import { Plane } from "lucide-react"
import { getAdminSession } from "@/lib/session"
import { getShipmentForPrint } from "@/lib/queries"
import { getCachedQrDataUrl } from "@/lib/qr-cache"
import { InvoiceActions } from "@/components/admin/invoice-actions"
import { WhatsAppButton } from "@/components/admin/whatsapp-button"
import { shipmentWhatsAppInfo } from "@/lib/whatsapp"
import { computeInvoice } from "@/lib/invoice-lines"
import { getPickupOffice } from "@/lib/pickup-office"

// Invoice-specific company details (provided by NGS)
const company = {
  shortName: "NGS",
  name: "NEXTLANE GLOBAL SHIPPING",
  addressLines: ["83 NW 15th Pl", "Pompano Beach, FL 33060", "USA"],
  phone: "+1 (754) 800-6115",
  email: "info@ngsshipping.com",
  website: "www.ngsshipping.com",
} as const

const NAVY = "#0a2a4a"
const GOLD = "#b8791a"
const TRACKING_URL = "https://www.ngsshipping.com/tracking"

// Keep the invoice on a single Letter page: neutralize the screen-only
// min-height/margins and prevent any page breaks inside the invoice.
const invoicePrintCss = `
div:has(> .invoice-page) {
  background: #f1f5f9 !important;
}
@media print {
  div:has(> .invoice-page) {
    min-height: 0 !important;
    background: #fff !important;
  }
  @page {
    size: letter;
    margin: 0.35in;
  }
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    background: #fff !important;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .invoice-page .max-w-3xl {
    max-width: none !important;
  }
  .keep-together {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .invoice-page {
    min-height: 0 !important;
    padding: 0 !important;
    margin: 0 !important;
    background: #fff !important;
  }
  .invoice-article {
    break-inside: avoid;
    page-break-inside: avoid;
    box-shadow: none !important;
    border-radius: 0 !important;
  }
  .no-print {
    display: none !important;
  }
}
`

const htgFormat = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })

function formatDate(value: string | null) {
  if (!value) return "—"
  return new Date(value).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })
}

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getAdminSession()
  if (!session) redirect("/admin/login")

  const { id } = await params
  const shipment = await getShipmentForPrint(id)
  if (!shipment) notFound()

  const customer = shipment.customers
  const { lines, subtotal: amount, generalFee, insurance, total, payment, isLegacy } = computeInvoice(shipment)
  const invoiceNo = `INV-${shipment.tracking_number.replace(/[^0-9A-Za-z]/g, "").slice(-8).toUpperCase()}`
  const paymentStatus = shipment.payment_status ?? "UNPAID"
  const isPaid = paymentStatus === "PAID"
  const pickupOffice = getPickupOffice(shipment.destination)

  // Sender is the saved customer account; recipient is who collects in Haiti.
  // Only show a separate "Sent by" block when they are different people.
  const senderName = (customer?.full_name ?? "").trim()
  const recipientName = (shipment.recipient_name ?? "").trim()
  const showSentBy =
    senderName.length > 0 &&
    recipientName.length > 0 &&
    senderName.toLowerCase() !== recipientName.toLowerCase()

  const qrDataUrl = await getCachedQrDataUrl(TRACKING_URL, {
    width: 200,
    margin: 1,
    dark: NAVY,
    light: "#ffffff",
  })

  return (
    <div className="invoice-page min-h-screen bg-slate-100 px-4 py-8 print:bg-white print:p-0">
      <style dangerouslySetInnerHTML={{ __html: invoicePrintCss }} />
      <div className="mx-auto max-w-3xl">
        <div className="no-print mb-6 flex flex-col gap-3">
          <InvoiceActions shipmentId={shipment.id} paymentStatus={paymentStatus} />
          <div className="flex justify-end">
            <WhatsAppButton
              info={shipmentWhatsAppInfo(shipment)}
              shipper={{ name: customer?.full_name, phone: customer?.phone }}
              recipient={{ name: shipment.recipient_name, phone: shipment.recipient_phone }}
            />
          </div>
        </div>

        <article className="invoice-article mx-auto overflow-hidden rounded-2xl bg-white text-slate-900 shadow-2xl print:rounded-none print:shadow-none">
          {/* Top accent bar */}
          <div className="h-2 w-full" style={{ backgroundColor: NAVY }}>
            <div className="h-full w-1/3" style={{ backgroundColor: GOLD }} />
          </div>

          <div className="p-6 sm:p-8 print:p-6">
            {/* Header */}
            <div className="flex flex-col gap-4 border-b border-slate-200 pb-4 sm:flex-row sm:items-start sm:justify-between print:flex-row print:items-start print:justify-between">
              <div className="flex items-start gap-3">
                <span
                  className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-xl text-white"
                  style={{ backgroundColor: NAVY }}
                  aria-hidden="true"
                >
                  <Plane className="h-6 w-6" style={{ color: GOLD }} />
                </span>
                <div>
                  <h1 className="font-display text-2xl font-extrabold leading-none tracking-tight" style={{ color: NAVY }}>
                    {company.shortName}
                  </h1>
                  <p className="mt-1 text-xs font-bold uppercase tracking-[0.15em]" style={{ color: GOLD }}>
                    {company.name}
                  </p>
                  <address className="mt-1.5 text-xs not-italic leading-snug text-slate-500">
                    {company.addressLines.map((line) => (
                      <span key={line}>
                        {line}
                        <br />
                      </span>
                    ))}
                    {company.phone}
                    <br />
                    {company.email} · {company.website}
                  </address>
                </div>
              </div>

              <div className="sm:text-right print:text-right">
                <p className="font-display text-2xl font-extrabold" style={{ color: NAVY }}>
                  INVOICE
                </p>
                <p className="mt-1 text-sm font-semibold text-slate-700">{invoiceNo}</p>
                <p className="text-sm text-slate-500">Issued: {formatDate(shipment.created_at)}</p>
                {/* Payment status stamp */}
                <span
                  className={`mt-2 inline-flex items-center gap-1.5 rounded-md border-2 px-3 py-1 text-sm font-extrabold uppercase tracking-widest ${
                    isPaid ? "border-emerald-600 text-emerald-600" : "border-red-600 text-red-600"
                  }`}
                >
                  {isPaid ? "Paid" : "Unpaid"}
                </span>
              </div>
            </div>

            <div className="keep-together grid gap-3 py-4 sm:grid-cols-2 print:grid-cols-2 print:text-[13px] print:leading-snug">
            {/* Shipment */}
            <div className="rounded-lg bg-slate-50 p-3">
              <p className="text-xs font-bold uppercase tracking-wide" style={{ color: GOLD }}>
                Shipment
              </p>
              <p className="mt-1 font-mono text-sm font-semibold text-slate-900 print:text-[13px]">{shipment.tracking_number}</p>
              <p className="text-sm text-slate-500 print:text-[13px]">
                {shipment.origin} → {shipment.destination}
              </p>
              <p className="text-sm text-slate-500 print:text-[13px]">Status: {shipment.status}</p>
              <p className="text-sm text-slate-500 print:text-[13px]">ETA: {formatDate(shipment.estimated_delivery)}</p>
            </div>

            {/* Recipient in Haiti */}
            {(shipment.recipient_name || shipment.recipient_address) && (
              <div className="rounded-lg bg-slate-50 p-3 print:[&_p]:text-[13px]">
                <p className="text-xs font-bold uppercase tracking-wide" style={{ color: GOLD }}>
                  Recipient in Haiti
                </p>
                <p className="mt-1 text-sm font-semibold text-slate-900">{shipment.recipient_name}</p>
                {shipment.recipient_phone && (
                  <p className="text-sm text-slate-700">Phone: {shipment.recipient_phone}</p>
                )}
                {shipment.recipient_address && <p className="text-sm text-slate-500">{shipment.recipient_address}</p>}
                {customer?.customer_code && (
                  <p className="text-sm text-slate-500">Customer ID: {customer.customer_code}</p>
                )}
              </div>
            )}

            {/* Sent by (only when the sender is a different person than the recipient) */}
            {showSentBy && (
              <div className="rounded-lg bg-slate-50 p-3 print:[&_p]:text-[13px]">
                <p className="text-xs font-bold uppercase tracking-wide" style={{ color: GOLD }}>
                  Sent by
                </p>
                <p className="mt-1 text-sm font-semibold text-slate-900">{customer?.full_name}</p>
                {customer?.phone && <p className="text-sm text-slate-700">Phone: {customer.phone}</p>}
                {customer?.email && <p className="text-sm text-slate-500">{customer.email}</p>}
              </div>
            )}

            {pickupOffice && (
              <div className="rounded-lg bg-slate-50 p-3 print:[&_p]:text-[13px]">
                <p className="text-xs font-bold uppercase tracking-wide" style={{ color: GOLD }}>
                  {pickupOffice.title}
                </p>
                {pickupOffice.addressLines.map((line, index) => (
                  <p
                    key={line}
                    className={index === 0 ? "mt-1 text-sm font-semibold text-slate-900" : "text-sm text-slate-500"}
                  >
                    {line}
                  </p>
                ))}
                <p className="text-sm text-slate-700">
                  {pickupOffice.agentPhoneLabel}: {pickupOffice.agentPhone}
                </p>
              </div>
            )}
            </div>

            {/* Line items */}
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-xs uppercase tracking-wide text-white" style={{ backgroundColor: NAVY }}>
                  <th className="rounded-l-md px-3 py-2 font-semibold">Description</th>
                  <th className="px-3 py-2 text-center font-semibold">Method</th>
                  <th className="px-3 py-2 text-center font-semibold">{isLegacy ? "Weight" : "Qty / Weight"}</th>
                  <th className="px-3 py-2 text-center font-semibold">{isLegacy ? "Rate" : "Price"}</th>
                  <th className="rounded-r-md px-3 py-2 text-right font-semibold">Amount</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => (
                  <tr key={index} className="border-b border-slate-100 print:text-[13px]">
                    <td className="px-3 py-2 text-slate-700">{line.description}</td>
                    <td className="px-3 py-2 text-center text-slate-500">{shipment.shipping_method}</td>
                    <td className="px-3 py-2 text-center text-slate-500">
                      {line.mode === "flat" ? `${line.quantity} pcs` : `${isLegacy ? shipment.weight_lb : line.weight_lb} lb`}
                    </td>
                    <td className="px-3 py-2 text-center text-slate-500">
                      {line.mode === "flat" ? `$${line.unit_price.toFixed(2)} ea` : `$${line.rate_per_lb.toFixed(2)}/lb`}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold text-slate-900">${line.total.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Totals */}
            <div className="keep-together mt-4 flex justify-end">
              <div className="flex w-full max-w-xs flex-col gap-1.5">
                <div className="flex justify-between text-sm text-slate-500">
                  <span>Shipping Amount</span>
                  <span>${amount.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-sm text-slate-500">
                  <span>General Fee</span>
                  <span>${generalFee.toFixed(2)}</span>
                </div>
                {insurance > 0 && (
                  <div className="flex justify-between text-sm text-slate-500">
                    <span>Insurance</span>
                    <span>${insurance.toFixed(2)}</span>
                  </div>
                )}
                <div
                  className="flex justify-between rounded-md px-3 py-2 text-base font-bold text-white"
                  style={{ backgroundColor: NAVY }}
                >
                  <span>Final Total (USD)</span>
                  <span>${total.toFixed(2)}</span>
                </div>
                {payment.rate != null && payment.totalHtg != null && (
                  <>
                    <div className="mt-1 flex justify-between text-sm text-slate-700">
                      <span>To du jour</span>
                      <span>1 USD = {htgFormat.format(payment.rate)} HTG</span>
                    </div>
                    <div className="flex justify-between text-base font-bold text-slate-900">
                      <span>Total pou peye (HTG)</span>
                      <span>{htgFormat.format(payment.totalHtg)} HTG</span>
                    </div>
                  </>
                )}
                <div className="flex justify-between text-sm text-slate-700">
                  <span>Lajan peman</span>
                  <span className="font-semibold text-slate-900">{payment.currency}</span>
                </div>
              </div>
            </div>

            {/* Terms + QR */}
            <div className="keep-together mt-5 grid gap-4 border-t border-slate-200 pt-4 sm:grid-cols-[1fr_auto] sm:items-start print:grid-cols-[1fr_auto] print:items-start">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide" style={{ color: GOLD }}>
                  Terms &amp; Conditions
                </p>
                <ul className="mt-1.5 flex flex-col gap-0.5 text-xs leading-snug text-slate-500">
                  <li>• Air Cargo Service.</li>
                  <li>• Tracking number provided.</li>
                  <li>• Customer must present ID when collecting shipment.</li>
                  <li>• NEXTLANE GLOBAL SHIPPING is not responsible for prohibited items.</li>
                </ul>
              </div>
              <div className="flex flex-col items-center gap-1 sm:items-end print:items-end">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qrDataUrl || "/placeholder.svg"} alt="Scan to track your shipment" className="h-24 w-24" />
                <p className="text-center text-[10px] leading-tight text-slate-400 sm:text-right print:text-right">
                  Scan to track
                  <br />
                  your shipment
                </p>
              </div>
            </div>

            <p className="mt-4 border-t border-slate-200 pt-3 text-center text-xs text-slate-400">
              Thank you for shipping with {company.name}. Your Cargo, Our Priority.
            </p>
          </div>
        </article>
      </div>
    </div>
  )
}
