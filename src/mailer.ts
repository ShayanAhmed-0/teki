/**
 * Outgoing email over SMTP (invitations). Enabled when SMTP_HOST is set; without it TEKI still works and shows
 * invite links for the admin to send by hand.
 */
import nodemailer, { type Transporter } from "nodemailer";

let transport: Transporter | null = null;
let transportKey = "";

export function mailEnabled(): boolean {
  return Boolean(process.env.SMTP_HOST?.trim());
}

function getTransport(): Transporter {
  const host = process.env.SMTP_HOST!.trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465;
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS;
  const key = JSON.stringify([host, port, secure, user, pass]);
  if (!transport || key !== transportKey) {
    // Fail fast: nodemailer waits up to 2 minutes by default, longer than proxies in front of the API (e.g. Vercel)
    // keep a request open, so the admin would get an error instead of the copy-the-link fallback. Some hosts
    // (e.g. Render's free plan) block SMTP ports, and then the connection just hangs.
    const timeouts = { connectionTimeout: 8_000, greetingTimeout: 8_000, socketTimeout: 12_000 };
    transport = nodemailer.createTransport({ host, port, secure, ...timeouts, ...(user ? { auth: { user, pass } } : {}) });
    transportKey = key;
  }
  return transport;
}

const fromAddress = () => process.env.SMTP_FROM?.trim() || process.env.SMTP_USER?.trim() || "teki@localhost";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export async function sendMail(msg: { to: string; subject: string; text: string; html: string; replyTo?: string }): Promise<void> {
  if (!mailEnabled()) throw new Error("Email isn't configured (SMTP_HOST is not set).");
  await getTransport().sendMail({ from: fromAddress(), ...msg });
}

/** Checks the SMTP connection and credentials (for startup logging). */
export async function verifyMail(): Promise<void> {
  if (!mailEnabled()) return;
  try {
    await getTransport().verify();
    console.log(`[mail] SMTP ready (${process.env.SMTP_HOST}), sending as ${fromAddress()}`);
  } catch (err) {
    console.warn(`[mail] SMTP check failed: ${(err as Error).message}. Invite emails won't be sent until this is fixed.`);
  }
}

export function inviteEmail(input: { orgName: string; inviterName: string; role: string; link: string; expiresAt: Date }) {
  const who = input.inviterName || "Someone";
  const role = input.role === "admin" ? "an admin" : input.role === "viewer" ? "a viewer" : "a member";
  const until = input.expiresAt.toUTCString().slice(0, 16);
  const subject = `${who} invited you to ${input.orgName} on TEKI`;
  const text = [
    `${who} invited you to join "${input.orgName}" on TEKI as ${role}.`,
    "",
    `Accept the invitation: ${input.link}`,
    "",
    `Sign in (or create an account) with this email address to accept. The link expires on ${until}.`,
    "If you weren't expecting this, you can ignore this email.",
  ].join("\n");
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f4f5;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#18181b">
<div style="max-width:480px;margin:0 auto;background:#fff;border-radius:12px;padding:28px">
<h1 style="font-size:18px;margin:0 0 12px">Join ${esc(input.orgName)} on TEKI</h1>
<p style="font-size:14px;line-height:1.5;margin:0 0 20px"><b>${esc(who)}</b> invited you to join <b>${esc(input.orgName)}</b> as ${role}.</p>
<p style="margin:0 0 20px"><a href="${esc(input.link)}" style="display:inline-block;background:#0277bd;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:14px;font-weight:600">Accept invitation</a></p>
<p style="font-size:12px;line-height:1.5;color:#71717a;margin:0">Sign in (or create an account) with this email address to accept. The link expires on ${esc(until)}.<br>If the button doesn't work, open: <a href="${esc(input.link)}" style="color:#0369a1;word-break:break-all">${esc(input.link)}</a></p>
</div></body></html>`;
  return { subject, text, html };
}
