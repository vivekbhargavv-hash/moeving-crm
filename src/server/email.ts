import "server-only";

/**
 * Email, for the Monday reminder — sent through Resend's HTTP API.
 *
 * Two settings in Vercel switch it on (HANDOFF § 7):
 *   RESEND_API_KEY  the key from resend.com
 *   EMAIL_FROM      who it is from, e.g. "Good Deal CRM <crm@moeving.com>",
 *                   on a domain verified in Resend
 *
 * Without them email is simply off, the way push is without its keys: the
 * reminder still goes to phones, and nothing fails. A failed send is logged
 * and skipped, so one bad address never stops everybody else's email.
 */
const API_KEY = process.env.RESEND_API_KEY;
const FROM = process.env.EMAIL_FROM;

export const emailConfigured = () => Boolean(API_KEY && FROM);

export async function sendEmail(message: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<boolean> {
  if (!API_KEY || !FROM) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from: FROM, ...message, to: [message.to] }),
    });
    if (!res.ok) {
      console.error("email failed", res.status, await res.text().catch(() => ""));
      return false;
    }
    return true;
  } catch (error) {
    console.error("email failed", error);
    return false;
  }
}
