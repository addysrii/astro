const DEFAULT_EMAIL_WEBHOOK_URL = 'https://script.google.com/macros/s/AKfycbyFZ7WWbsEZsRVZd63R0NnoNaZ2H-EcMmfp836YNWJ3fRihCGyCuFtCNQ5nUHcp0SfX/exec';

const resolveEmailWebhookUrl = (value) => {
  const rawUrl = value || process.env.EMAIL_STUDIO_WEBHOOK_URL || DEFAULT_EMAIL_WEBHOOK_URL;
  let url;

  try {
    url = new URL(rawUrl);
  } catch (_) {
    throw new Error('Email webhook must be a valid Google Apps Script URL.');
  }

  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'script.google.com' ||
    !url.pathname.startsWith('/macros/') ||
    !url.pathname.endsWith('/exec') ||
    url.username ||
    url.password
  ) {
    throw new Error('Email webhook must be an HTTPS Google Apps Script deployment URL.');
  }

  return url.toString();
};

module.exports = { resolveEmailWebhookUrl, DEFAULT_EMAIL_WEBHOOK_URL };
