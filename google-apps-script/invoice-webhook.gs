const INVOICE_WEBHOOK_SECRET = "replace-with-your-secret";

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    const incomingSecret = String(body.secret || "");

    if (!incomingSecret || incomingSecret !== INVOICE_WEBHOOK_SECRET) {
      return jsonOutput({
        success: false,
        error: "Unauthorized request.",
        hint: "The request secret does not match INVOICE_WEBHOOK_SECRET."
      });
    }

    const order = body.order && typeof body.order === "object" ? body.order : {};
    const customer = order.customer && typeof order.customer === "object" ? order.customer : {};
    const customerEmail = String(body.customerEmail || customer.email || "").trim();
    const appName = String(body.appName || "Vatsaura").trim() || "Vatsaura";

    if (!customerEmail) {
      return jsonOutput({
        success: false,
        error: "Customer email is required."
      });
    }

    const invoice = buildInvoiceEmail(order, appName);

    MailApp.sendEmail({
      to: customerEmail,
      subject: invoice.subject,
      htmlBody: invoice.html,
      body: invoice.text,
      name: appName + " Team"
    });

    return jsonOutput({ success: true });
  } catch (error) {
    return jsonOutput({
      success: false,
      error: error && error.message ? error.message : String(error),
      hint: "Check Apps Script execution logs, MailApp quota, and web app deployment permissions."
    });
  }
}

function buildInvoiceEmail(order, appName) {
  const safeOrder = order && typeof order === "object" ? order : {};
  const customer = safeOrder.customer && typeof safeOrder.customer === "object" ? safeOrder.customer : {};
  const items = Array.isArray(safeOrder.items) ? safeOrder.items : [];
  const customerName = String(customer.name || "Customer").trim() || "Customer";
  const orderId = String(safeOrder.id || "").trim() || "N/A";
  const dateLabel = String(safeOrder.dateLabel || "").trim() || Utilities.formatDate(new Date(), "Asia/Kolkata", "dd/MM/yyyy HH:mm:ss");
  const paymentMethod = String(safeOrder.paymentMethod || "").trim() || "N/A";
  const status = String(safeOrder.status || "").trim() || "Placed";
  const shippingLines = [
    String(customer.address || "").trim(),
    [String(customer.city || "").trim(), String(customer.pincode || "").trim()].filter(Boolean).join(" - "),
    String(customer.landmark || "").trim()
  ].filter(Boolean);

  const itemRows = items.map(function (item, index) {
    const quantity = Math.max(1, Number(item && item.quantity || 1));
    const unitPrice = Number(item && item.price || 0);
    const lineTotal = unitPrice * quantity;
    const size = String(item && (item.selectedSize || item.size) || "").trim();
    const color = String(item && (item.selectedColor || item.color) || "").trim();
    const variants = [size, color].filter(Boolean).join(" | ");

    return {
      label: String(item && item.name || ("Item " + (index + 1))).trim() || ("Item " + (index + 1)),
      variants: variants,
      quantity: quantity,
      unitPrice: unitPrice,
      lineTotal: lineTotal
    };
  });

  const summaryLines = [
    "Subtotal: " + formatCurrencyInr(safeOrder.itemsSubtotal),
    Number(safeOrder.codCharge || 0) > 0 ? "COD Charge: " + formatCurrencyInr(safeOrder.codCharge) : "",
    Number(safeOrder.auraPointsUsed || 0) > 0 ? "Wallet Used: " + formatCurrencyInr(safeOrder.auraPointsUsed) : "",
    "Total: " + formatCurrencyInr(safeOrder.total),
    Number(safeOrder.remainingPayable || 0) > 0 ? "Amount Paid Online/On Delivery: " + formatCurrencyInr(safeOrder.remainingPayable) : ""
  ].filter(Boolean);

  const text = [
    "Hello " + customerName + ",",
    "",
    "Thank you for shopping with " + appName + ". Your order has been placed successfully.",
    "",
    "Order ID: " + orderId,
    "Order Date: " + dateLabel,
    "Payment Method: " + paymentMethod,
    "Order Status: " + status,
    "",
    "Items:",
    itemRows.length
      ? itemRows.map(function (item, index) {
          return (index + 1) + ". " + item.label + (item.variants ? " (" + item.variants + ")" : "") + " x" + item.quantity + " - " + formatCurrencyInr(item.lineTotal);
        }).join("\n")
      : "No line items available.",
    "",
    summaryLines.join("\n"),
    "",
    "Delivery Address:",
    shippingLines.length ? shippingLines.join("\n") : "Address not available.",
    "",
    "Phone: " + (String(customer.phone || "").trim() || "N/A"),
    "",
    "Regards,",
    appName + " Team"
  ].join("\n");

  const itemsHtml = itemRows.length
    ? itemRows.map(function (item) {
        return '<tr>' +
          '<td style="padding:8px;border:1px solid #e5e5e5;">' + escapeHtml(item.label) + (item.variants ? '<div style="color:#666;font-size:12px;margin-top:4px;">' + escapeHtml(item.variants) + '</div>' : '') + '</td>' +
          '<td style="padding:8px;border:1px solid #e5e5e5;text-align:center;">' + item.quantity + '</td>' +
          '<td style="padding:8px;border:1px solid #e5e5e5;text-align:right;">' + escapeHtml(formatCurrencyInr(item.unitPrice)) + '</td>' +
          '<td style="padding:8px;border:1px solid #e5e5e5;text-align:right;">' + escapeHtml(formatCurrencyInr(item.lineTotal)) + '</td>' +
        '</tr>';
      }).join("")
    : '<tr><td colspan="4" style="padding:8px;border:1px solid #e5e5e5;">No line items available.</td></tr>';

  const html =
    '<div style="font-family:Arial,sans-serif;color:#111;line-height:1.5;">' +
      '<h2 style="margin:0 0 12px;">' + escapeHtml(appName) + ' Invoice</h2>' +
      '<p style="margin:0 0 6px;">Hello ' + escapeHtml(customerName) + ',</p>' +
      '<p style="margin:0 0 16px;">Thank you for shopping with ' + escapeHtml(appName) + '. Your order has been placed successfully.</p>' +
      '<table style="border-collapse:collapse;width:100%;margin-bottom:16px;">' +
        '<tr><td style="padding:6px 0;"><strong>Order ID:</strong></td><td style="padding:6px 0;">' + escapeHtml(orderId) + '</td></tr>' +
        '<tr><td style="padding:6px 0;"><strong>Order Date:</strong></td><td style="padding:6px 0;">' + escapeHtml(dateLabel) + '</td></tr>' +
        '<tr><td style="padding:6px 0;"><strong>Payment Method:</strong></td><td style="padding:6px 0;">' + escapeHtml(paymentMethod) + '</td></tr>' +
        '<tr><td style="padding:6px 0;"><strong>Status:</strong></td><td style="padding:6px 0;">' + escapeHtml(status) + '</td></tr>' +
      '</table>' +
      '<table style="border-collapse:collapse;width:100%;margin-bottom:16px;">' +
        '<thead>' +
          '<tr>' +
            '<th style="padding:8px;border:1px solid #e5e5e5;text-align:left;background:#f7f7f7;">Item</th>' +
            '<th style="padding:8px;border:1px solid #e5e5e5;text-align:center;background:#f7f7f7;">Qty</th>' +
            '<th style="padding:8px;border:1px solid #e5e5e5;text-align:right;background:#f7f7f7;">Price</th>' +
            '<th style="padding:8px;border:1px solid #e5e5e5;text-align:right;background:#f7f7f7;">Total</th>' +
          '</tr>' +
        '</thead>' +
        '<tbody>' + itemsHtml + '</tbody>' +
      '</table>' +
      '<div style="margin-bottom:16px;">' + summaryLines.map(function (line) { return '<div>' + escapeHtml(line) + '</div>'; }).join("") + '</div>' +
      '<div style="margin-bottom:16px;">' +
        '<strong>Delivery Address:</strong>' +
        '<div>' + (shippingLines.length ? shippingLines.map(escapeHtml).join("<br />") : "Address not available.") + '</div>' +
        '<div>Phone: ' + escapeHtml(String(customer.phone || "").trim() || "N/A") + '</div>' +
      '</div>' +
      '<p style="margin:0;">Regards,<br />' + escapeHtml(appName) + ' Team</p>' +
    '</div>';

  return {
    subject: appName + " Invoice - " + orderId,
    text: text,
    html: html
  };
}

function formatCurrencyInr(value) {
  return "Rs. " + Number(value || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  });
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function jsonOutput(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
