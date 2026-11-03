const nodemailer = require('nodemailer');

// Simple in-memory rate limiter (per instance). Good enough for Vercel serverless bursts.
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 5;
const rateBuckets = new Map();

function isRateLimited(ip) {
  const now = Date.now();
  const bucket = rateBuckets.get(ip) || [];
  const recent = bucket.filter(t => now - t < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX) {
    rateBuckets.set(ip, recent);
    return true;
  }
  recent.push(now);
  rateBuckets.set(ip, recent);
  return false;
}

function sanitize(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ALLOWED_SUBJECTS = [
  'Bug / Problème technique',
  'Suggestion / Amélioration',
  'Nouvelle fonctionnalité',
  'Problème d\'installation',
  'Problème de téléchargement',
  'Demande de partenariat',
  'Signaler un contenu',
  'Presse / Média',
  'Autre'
];

module.exports = async function handler(req, res) {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const ip = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').toString().split(',')[0].trim();
  if (isRateLimited(ip)) {
    return res.status(429).json({ ok: false, error: 'Too many requests. Please try again later.' });
  }

  const { name, email, subject, message } = req.body || {};

  if (!name || !email || !message) {
    return res.status(400).json({ ok: false, error: 'Missing required fields' });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    return res.status(400).json({ ok: false, error: 'Invalid email address' });
  }

  if (typeof name !== 'string' || name.length > 100) {
    return res.status(400).json({ ok: false, error: 'Invalid name' });
  }
  if (typeof message !== 'string' || message.length > 5000) {
    return res.status(400).json({ ok: false, error: 'Invalid message' });
  }

  const safeSubject = ALLOWED_SUBJECTS.includes(subject) ? subject : 'Autre';

  // SMTP config
  const smtpHost = process.env.SMTP_HOST;
  const smtpPort = parseInt(process.env.SMTP_PORT || '587', 10);
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  const smtpTo = process.env.SMTP_TO || smtpUser;

  if (!smtpHost || !smtpUser || !smtpPass) {
    console.error('SMTP environment variables missing');
    return res.status(500).json({ ok: false, error: 'Server email not configured' });
  }

  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure: smtpPort === 465,
    auth: { user: smtpUser, pass: smtpPass }
  });

  const safeName = sanitize(name);
  const safeEmail = sanitize(email);
  const safeMessage = sanitize(message).replace(/\n/g, '<br>');

  const mailOptions = {
    from: `"YT Downloader Contact" <${smtpUser}>`,
    to: smtpTo,
    replyTo: email,
    subject: `[YT Downloader] ${safeSubject} — ${safeName}`,
    html: `
      <h2>Nouveau message de contact</h2>
      <p><strong>Nom:</strong> ${safeName}</p>
      <p><strong>Email:</strong> ${safeEmail}</p>
      <p><strong>Sujet:</strong> ${sanitize(safeSubject)}</p>
      <p><strong>Message:</strong></p>
      <p>${safeMessage}</p>
    `
  };

  try {
    await transporter.sendMail(mailOptions);
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('Email send error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to send email' });
  }
};