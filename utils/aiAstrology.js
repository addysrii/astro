const { calculateKundaliMatch } = require('./kundali');
const { calculateNumerologyMatch } = require('./numerology');
const { getZodiacCompatibility } = require('./astrology');

/**
 * Calculates Kundali & Numerology compatibility using AI (ChatGPT / Grok)
 * Falls back to authentic mathematical 36 Guna Milan & Numerology engine if API key is not configured.
 */
async function getAiKundaliMatch(user1, user2) {
  const apiKey = process.env.GROK_API_KEY || process.env.XAI_API_KEY || process.env.OPENAI_API_KEY;
  const isGrok = Boolean(process.env.GROK_API_KEY || process.env.XAI_API_KEY);

  // Fallback mathematical Kundali & Numerology calculation
  const fallbackKundali = calculateKundaliMatch(user1?.zodiacSign || 'Pisces', user2?.zodiacSign || 'Cancer');
  const fallbackNumerology = calculateNumerologyMatch(user1?.dob, user2?.dob, user1?.name, user2?.name);
  const fallbackAstro = getZodiacCompatibility(user1?.zodiacSign || 'Pisces', user2?.zodiacSign || 'Cancer');

  const fallbackScore = Math.min(99, Math.max(62, Math.round(
    (fallbackKundali.percentage * 0.45) +
    (fallbackNumerology.score * 0.35) +
    (fallbackAstro * 0.20)
  )));

  const fallbackResult = {
    score: fallbackScore,
    gunasMatched: fallbackKundali.gunasMatched,
    maxGunas: 36,
    recommendation: fallbackKundali.recommendation,
    astroNote: `Kundali Match: ${fallbackKundali.gunasMatched}/36 Gunas. Mulank ${fallbackNumerology.mulank1} & ${fallbackNumerology.mulank2} syncs with Life Path ${fallbackNumerology.bhagyank1} & ${fallbackNumerology.bhagyank2} for cosmic harmony.`,
    badges: [
      `Kundali ${fallbackKundali.gunasMatched}/36 Gunas`,
      fallbackKundali.gunasMatched >= 24 ? 'Uttam Guna Match ✦' : 'Cosmic Match',
      `Mulank ${fallbackNumerology.mulank1} & ${fallbackNumerology.mulank2}`
    ],
    whyText: `Kundali Match: ${fallbackKundali.gunasMatched}/36 Gunas (${fallbackKundali.recommendation}). Life Path ${fallbackNumerology.bhagyank1} & ${fallbackNumerology.bhagyank2} creates cosmic resonance between ${user1?.name || 'you'} and ${user2?.name || 'them'}.`
  };

  if (!apiKey) {
    return fallbackResult;
  }

  try {
    const endpoint = isGrok
      ? 'https://api.x.ai/v1/chat/completions'
      : 'https://api.openai.com/v1/chat/completions';
    
    const model = isGrok ? 'grok-beta' : 'gpt-3.5-turbo';

    const prompt = `You are a world-renowned Vedic Astrologer and Numerologist API.
Calculate the authentic Kundali Guna Milan (out of 36 Gunas) and Numerology Compatibility score between two individuals.

Person 1:
- Name: ${user1?.name || 'Person 1'}
- Date of Birth: ${user1?.dob || '1998-05-14'}
- Zodiac Sign / Moon Rashi: ${user1?.zodiacSign || 'Taurus'}
- Birth Time: ${user1?.birthTime || 'Unknown'}
- Birth City: ${user1?.birthCity || 'Unknown'}

Person 2:
- Name: ${user2?.name || 'Person 2'}
- Date of Birth: ${user2?.dob || '1999-11-20'}
- Zodiac Sign / Moon Rashi: ${user2?.zodiacSign || 'Scorpio'}
- Birth Time: ${user2?.birthTime || 'Unknown'}
- Birth City: ${user2?.birthCity || 'Unknown'}

Evaluate:
1. Kundali Guna Milan score out of 36 Gunas (Varna, Vashya, Tara, Yoni, Graha Maitri, Gana, Bhakoot, Nadi).
2. Numerology Mulank & Bhagyank Life Path harmony.
3. Total compatibility score (0 to 100%).

Respond ONLY with a JSON object (no markdown, no code blocks):
{
  "score": number (0-100),
  "gunasMatched": number (0-36),
  "recommendation": string ("Uttam Guna Milan", "Madhyam Guna Milan", etc.),
  "astroNote": string (2-3 engaging sentences describing their Kundali & Numerology connection),
  "badges": array of 2-3 short strings,
  "whyText": string (2-3 sentences explaining why they were matched)
}`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: model,
        messages: [
          { role: 'system', content: 'You are a precise JSON-only API for Vedic Kundali and Numerology compatibility calculations.' },
          { role: 'user', content: prompt }
        ],
        temperature: 0.7,
        max_tokens: 400
      })
    });

    if (response.ok) {
      const data = await response.json();
      let content = data.choices?.[0]?.message?.content || '';
      content = content.replace(/```json/g, '').replace(/```/g, '').trim();
      const parsed = JSON.parse(content);
      return {
        score: Math.min(99, Math.max(50, parsed.score || fallbackScore)),
        gunasMatched: Math.min(36, Math.max(0, parsed.gunasMatched || fallbackKundali.gunasMatched)),
        maxGunas: 36,
        recommendation: parsed.recommendation || fallbackKundali.recommendation,
        astroNote: parsed.astroNote || fallbackResult.astroNote,
        badges: parsed.badges || fallbackResult.badges,
        whyText: parsed.whyText || fallbackResult.whyText
      };
    } else {
      console.warn('[AI Astrology] API request failed with status:', response.status);
      return fallbackResult;
    }
  } catch (err) {
    console.error('[AI Astrology] Error fetching AI Kundali match:', err.message);
    return fallbackResult;
  }
}

module.exports = {
  getAiKundaliMatch
};
