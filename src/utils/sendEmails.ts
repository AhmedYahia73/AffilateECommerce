import nodemailer from "nodemailer";

function getTransporter() {
  const emailPort = Number(process.env.EMAIL_PORT) || 465;
  const emailSecure =
    process.env.EMAIL_SECURE !== undefined
      ? process.env.EMAIL_SECURE === "true"
      : emailPort === 465;

  return nodemailer.createTransport({
    host: process.env.EMAIL_HOST || "smtp.gmail.com",
    port: emailPort,
    secure: emailSecure,
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASS,
    },
  });
}

const getFromAddress = () => {
  const fromName = process.env.EMAIL_FROM_NAME || "WegoStores";
  return `"${fromName}" <${process.env.EMAIL_USER}>`;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Page that reads the token and calls `POST /api/affiliate/verify-email`. */
function getVerificationLink(token: string): string {
  const dashboard = (process.env.AFFILIATE_DASHBOARD_URL || "https://affiliate.wegostores.com").replace(/\/+$/, "");
  return `${dashboard}/verify-email?token=${encodeURIComponent(token)}`;
}

export async function sendAffiliateVerificationEmail(params: { to: string; name: string; token: string }) {
  const link = getVerificationLink(params.token);
  const lines = [
    "شكراً لتسجيلك في برنامج الأفلييت. اضغط على الرابط لتأكيد بريدك الإلكتروني.",
    "الرابط صالح لمدة 24 ساعة. بعد التأكيد نراجع بياناتك ونرسل لك النتيجة.",
  ];
  await getTransporter().sendMail({
    from: getFromAddress(),
    to: params.to,
    subject: "تأكيد البريد الإلكتروني — WegoStores",
    text: [`مرحباً ${params.name}،`, ...lines, link].join("\n"),
    html: `<div style="font-family:'Segoe UI',Tahoma,Arial,sans-serif;direction:rtl;text-align:right;padding:24px;color:#111827;">
      <p style="font-weight:600;">مرحباً ${escapeHtml(params.name)}،</p>
      ${lines.map((line) => `<p style="line-height:1.8;">${line}</p>`).join("")}
      <p><a href="${escapeHtml(link)}" style="display:inline-block;background:#2563eb;color:#ffffff;padding:12px 24px;border-radius:8px;text-decoration:none;">تأكيد البريد</a></p>
    </div>`,
  });
}
