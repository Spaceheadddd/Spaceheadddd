// Channels: email via Nodemailer when SMTP_URL is set (e.g. Brevo/Resend free tier), otherwise "log" (stored, not sent).
const nodemailer = require("nodemailer");
const transport = process.env.SMTP_URL ? nodemailer.createTransport(process.env.SMTP_URL) : null;
const FROM = process.env.MAIL_FROM || "Growth Engine <no-reply@example.com>";

async function sendEmail({ to, subject, text, attachments }) {
  if (!transport) return { channel: "log", status: "logged" };
  await transport.sendMail({ from: FROM, to, subject, text, attachments });
  return { channel: "email", status: "sent" };
}
module.exports = { sendEmail };
