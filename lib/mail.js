import nodemailer from 'nodemailer';

// Sends email from your own Gmail, using a Google "app password" (Google Account > Security > App passwords).
// Set GMAIL_USER and GMAIL_APP_PASSWORD in Vercel. Gmail allows about 500 emails a day, free.
let tx;
export const mailReady = () => !!(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
export async function sendMail({ to, subject, text, html, ics, replyTo, fromName }) {
  if (!mailReady()) throw new Error('Email is not set up yet');
  tx = tx || nodemailer.createTransport({ service: 'gmail', auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD } });
  const msg = { from: { name: fromName || 'Waffle', address: process.env.GMAIL_USER }, to, subject, text, html, replyTo };
  if (ics) msg.icalEvent = { method: 'REQUEST', filename: 'invite.ics', content: ics };
  return tx.sendMail(msg);
}
