// AI Interpretation Layer over Deterministic Astronomical Vedic & Ashtakoot Engine

const { calculateVedicBirthChart } = require('../services/vedicAstrology');
const { calculateAshtakootMatch } = require('../services/ashtakootMilan');
const { getMulank, getBhagyank, getNamank } = require('./numerology');

/**
 * Call OpenAI / Grok Chat Completions API purely for natural language interpretation
 */
async function callLlmForText(systemPrompt, userPrompt) {
  const apiKey = process.env.OPENAI_API_KEY || process.env.GROK_API_KEY || process.env.XAI_API_KEY;
  const isGrok = Boolean(process.env.GROK_API_KEY || process.env.XAI_API_KEY);

  if (!apiKey) return null;

  const endpoint = isGrok
    ? 'https://api.x.ai/v1/chat/completions'
    : 'https://api.openai.com/v1/chat/completions';
  
  const model = isGrok ? 'grok-beta' : (process.env.OPENAI_MODEL || 'gpt-4o-mini');

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        temperature: 0.7,
        max_tokens: 300
      })
    });

    if (response.ok) {
      const data = await response.json();
      let content = data.choices?.[0]?.message?.content || '';
      content = content.replace(/```json/g, '').replace(/```/g, '').trim();
      return JSON.parse(content);
    }
  } catch (err) {
    console.warn('[AI Astrology] LLM interpretation call warning:', err.message);
  }
  return null;
}

/**
 * Computes deterministic Vedic Birth Chart & requests LLM ONLY for text summary
 */
async function getAiVedicBirthChart(userData) {
  if (!userData?.dob) {
    throw new Error('Date of birth (dob) is required for Vedic calculation.');
  }
  if (!userData?.birthTime) {
    throw new Error('Local birth time (birthTime) is required for Vedic calculation.');
  }
  if (!userData?.birthCity) {
    throw new Error('Birth city (birthCity) is required for Vedic calculation.');
  }

  // 1. Deterministic Astronomical Calculation
  const chart = await calculateVedicBirthChart(userData);

  // 2. Deterministic Numerology
  const mulank = getMulank(userData.dob);
  const bhagyank = getBhagyank(userData.dob);
  const namank = getNamank(userData.name);

  // 3. Natural Language Interpretation via LLM
  const systemPrompt = `You are a Vedic Astrologer interpretation API.
Given PRE-CALCULATED authentic astronomical values, generate ONLY a 1-2 sentence human-readable astrological summary.
Do NOT recalculate or modify any numbers or placement names.

Respond ONLY with a JSON object:
{
  "summaryText": string (1-2 sentences summarizing their Vedic chart)
}`;

  const userPrompt = `Calculated Chart:
Name: ${userData.name || 'User'}
Surya Rashi: ${chart.suryaRashi}
Chandra Rashi: ${chart.chandraRashi}
Nakshatra: ${chart.nakshatra} (Pada ${chart.nakshatraPada})
Lagna: ${chart.lagna} (${chart.lagnaDegree}°)
Rashi Swami: ${chart.rashiSwami}
Tattva: ${chart.tattva}
Mulank: ${mulank}, Bhagyank: ${bhagyank}, Namank: ${namank}`;

  const llmResult = await callLlmForText(systemPrompt, userPrompt);

  const fallbackSummary = `${chart.tattva} chart with ${chart.rashiSwami} influence in ${chart.nakshatra} Nakshatra (Pada ${chart.nakshatraPada}). Mulank ${mulank} and Bhagyank ${bhagyank} align for intuitive clarity.`;

  return {
    suryaRashi: chart.suryaRashi,
    chandraRashi: chart.chandraRashi,
    moonLongitude: chart.moonLongitude,
    sunLongitude: chart.sunLongitude,
    nakshatra: chart.nakshatra,
    nakshatraPada: chart.nakshatraPada,
    lagna: chart.lagna,
    lagnaDegree: chart.lagnaDegree,
    rashiSwami: chart.rashiSwami,
    tattva: chart.tattva,
    symbol: chart.symbol,
    mulank,
    bhagyank,
    namank,
    summaryText: llmResult?.summaryText ?? fallbackSummary
  };
}

/**
 * Computes deterministic Ashtakoot 36 Guna Milan & requests LLM ONLY for text explanation
 */
async function getAiKundaliMatch(user1, user2) {
  if (!user1?.dob || !user2?.dob) {
    throw new Error('Both users must have a valid Date of Birth (dob) for Kundali matching.');
  }

  // 1. Deterministic Astronomical Chart for User 1
  const chart1 = await calculateVedicBirthChart({
    dob: user1.dob,
    birthTime: user1.birthTime || '12:00',
    birthCity: user1.birthCity || 'New Delhi',
    name: user1.name
  });

  // 2. Deterministic Astronomical Chart for User 2
  const chart2 = await calculateVedicBirthChart({
    dob: user2.dob,
    birthTime: user2.birthTime || '12:00',
    birthCity: user2.birthCity || 'New Delhi',
    name: user2.name
  });

  // 3. Deterministic Ashtakoot 36 Guna Milan
  const match = calculateAshtakootMatch(chart1, chart2);

  // 4. Deterministic Numerology
  const mulank1 = getMulank(user1.dob);
  const mulank2 = getMulank(user2.dob);
  const bhagyank1 = getBhagyank(user1.dob);
  const bhagyank2 = getBhagyank(user2.dob);

  // 5. Natural Compatibility Score (0 to 100, no artificial score inflation)
  const rawScore = Math.round((match.gunasMatched / 36) * 100);
  const score = Math.max(0, Math.min(100, rawScore));

  // 6. LLM Interpretation ONLY
  const systemPrompt = `You are a Vedic Kundali Matching interpretation API.
Given PRE-CALCULATED 36 Guna Ashtakoot values, generate ONLY natural language insights.
Do NOT change any score numbers or Guna values.

Respond ONLY with a JSON object:
{
  "astroNote": string (2-3 sentences describing their Kundali & Numerology connection),
  "badges": array of 2-3 short strings,
  "whyText": string (2-3 sentences explaining why they were matched)
}`;

  const userPrompt = `Calculated Ashtakoot Kundali Match between ${user1.name || 'User 1'} & ${user2.name || 'User 2'}:
Person 1: ${chart1.chandraRashi}, Nakshatra: ${chart1.nakshatra} (Pada ${chart1.nakshatraPada}), Mulank ${mulank1}
Person 2: ${chart2.chandraRashi}, Nakshatra: ${chart2.nakshatra} (Pada ${chart2.nakshatraPada}), Mulank ${mulank2}
Gunas Matched: ${match.gunasMatched} / 36 (${match.recommendation})
Breakdown: Varna=${match.breakdown.varna}, Vashya=${match.breakdown.vashya}, Tara=${match.breakdown.tara}, Yoni=${match.breakdown.yoni}, Maitri=${match.breakdown.maitri}, Gana=${match.breakdown.gana}, Bhakoot=${match.breakdown.bhakoot}, Nadi=${match.breakdown.nadi}`;

  const llmResult = await callLlmForText(systemPrompt, userPrompt);

  const fallbackNote = `Ashtakoot Kundali Match: ${match.gunasMatched}/36 Gunas (${match.recommendation}). Mulank ${mulank1} & ${mulank2} syncs with Bhagyank ${bhagyank1} & ${bhagyank2} for cosmic alignment.`;
  const fallbackWhy = `Ashtakoot Kundali Match: ${match.gunasMatched}/36 Gunas (${match.recommendation}). Life Path ${bhagyank1} & ${bhagyank2} creates cosmic resonance between ${user1.name || 'them'} and ${user2.name || 'them'}.`;
  const fallbackBadges = [
    `Kundali ${match.gunasMatched}/36 Gunas`,
    match.gunasMatched >= 24 ? 'Uttam Guna Match ✦' : 'Ashtakoot Sync',
    `Mulank ${mulank1} & ${mulank2}`
  ];

  return {
    score,
    gunasMatched: match.gunasMatched,
    maxGunas: 36,
    recommendation: match.recommendation,
    breakdown: match.breakdown,
    mulank1,
    mulank2,
    bhagyank1,
    bhagyank2,
    astroNote: llmResult?.astroNote ?? fallbackNote,
    badges: llmResult?.badges ?? fallbackBadges,
    whyText: llmResult?.whyText ?? fallbackWhy
  };
}

module.exports = {
  getAiVedicBirthChart,
  getAiKundaliMatch
};
