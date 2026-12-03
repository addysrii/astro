const IST_OFFSET_MINUTES = 330;

const parseIstDateTime = (value) => {
  if (typeof value !== 'string') {
    throw new Error('Scheduled time must be an IST date and time.');
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) {
    throw new Error('Scheduled time must use the YYYY-MM-DDTHH:mm format.');
  }

  const [, yearText, monthText, dayText, hourText, minuteText] = match;
  const [year, month, day, hour, minute] = [
    yearText,
    monthText,
    dayText,
    hourText,
    minuteText,
  ].map(Number);
  const localTime = Date.UTC(year, month - 1, day, hour, minute);
  const date = new Date(localTime - IST_OFFSET_MINUTES * 60 * 1000);

  const normalized = new Date(localTime);
  if (
    normalized.getUTCFullYear() !== year ||
    normalized.getUTCMonth() !== month - 1 ||
    normalized.getUTCDate() !== day ||
    normalized.getUTCHours() !== hour ||
    normalized.getUTCMinutes() !== minute
  ) {
    throw new Error('Scheduled time is not a valid calendar date.');
  }

  return date;
};

module.exports = { parseIstDateTime };
