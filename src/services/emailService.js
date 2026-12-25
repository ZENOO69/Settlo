const { Resend } = require('resend');
const { env, getIntegrationStatus } = require('../config/env');
const logger = require('../config/logger');

let resendClient = null;

function getResend() {
  if (!getIntegrationStatus().email.configured) return null;
  if (!resendClient) {
    resendClient = new Resend(env.resend.apiKey);
  }
  return resendClient;
}

async function sendEmail({ to, subject, html, text }) {
  const client = getResend();
  if (!client) {
    logger.warn('Email skipped because RESEND_API_KEY is not configured', { to, subject });
    return { sent: false, configured: false, reason: 'RESEND_API_KEY is not configured.' };
  }

  try {
    const { data, error } = await client.emails.send({
      from: env.resend.emailFrom,
      to: Array.isArray(to) ? to : [to],
      subject,
      html,
      text,
    });
    if (error) {
      logger.error('Resend API returned error', { error: error.message || error, to, subject });
      return { sent: false, configured: true, error: error.message || 'Email delivery error' };
    }
    logger.info('Transactional email dispatched', { id: data?.id, to, subject });
    return { sent: true, configured: true, id: data?.id || null };
  } catch (err) {
    logger.error('Email dispatch exception', { error: err.message, to, subject });
    return { sent: false, configured: true, error: err.message };
  }
}

module.exports = { sendEmail };
