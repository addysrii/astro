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
        temperature: 0.0,
        seed: 42,
        max_tokens: 600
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
 * Computes deterministic Vedic Birth Chart & requests LLM for astrological summary
 */
async function getAiVedicBirthChart(userData) {
  const safeData = {
    ...userData,
    name: userData?.name || 'User',
    dob: userData?.dob || new Date('1998-06-15'),
    birthTime: userData?.birthTime || '12:00 PM',
    birthCity: userData?.birthCity || userData?.location || 'New Delhi, India'
  };

  // 1. Astronomical Calculation
  const chart = await calculateVedicBirthChart(safeData);

  // 2. Numerology
  const mulank = getMulank(safeData.dob);
  const bhagyank = getBhagyank(safeData.dob);
  const namank = getNamank(safeData.name);

  // 3. Natural Language Interpretation via LLM
  const systemPrompt = `You are an authentic Vedic Astrologer AI.
Given the calculated astronomical Vedic birth chart placements, generate a warm, premium, 1-2 sentence astrological insight.

Respond ONLY with a JSON object:
{
  "summaryText": string (1-2 sentences summarizing their Vedic chart)
}`;

  const userPrompt = `Vedic Birth Chart:
Name: ${safeData.name}
Surya Rashi (Sun Sign): ${chart.suryaRashi}
Chandra Rashi (Moon Sign): ${chart.chandraRashi}
Nakshatra: ${chart.nakshatra} (Pada ${chart.nakshatraPada})
Lagna (Ascendant): ${chart.lagna} (${chart.lagnaDegree}°)
Rashi Lord: ${chart.rashiSwami}
Tattva (Element): ${chart.tattva}
Mulank: ${mulank}, Bhagyank: ${bhagyank}, Namank: ${namank}`;

  const llmResult = await callLlmForText(systemPrompt, userPrompt);

  const fallbackSummary = `${chart.tattva} chart with ${chart.rashiSwami} influence in ${chart.nakshatra} Nakshatra (Pada ${chart.nakshatraPada}). Mulank ${mulank} and Bhagyank ${bhagyank} align for intuitive clarity.`;

  return {
    suryaRashi: chart.suryaRashi,
    chandraRashi: chart.chandraRashi,
    suryaIndex: chart.suryaIndex,
    chandraIndex: chart.chandraIndex,
    moonLongitude: chart.moonLongitude,
    sunLongitude: chart.sunLongitude,
    nakshatra: chart.nakshatra,
    nakshatraPada: chart.nakshatraPada,
    lagna: chart.lagna,
    lagnaIndex: chart.lagnaIndex,
    lagnaDegree: chart.lagnaDegree,
    rashiSwami: chart.rashiSwami,
    tattva: chart.tattva,
    symbol: chart.symbol,
    mulank,
    bhagyank,
    namank,
    planets: chart.planets,
    summaryText: llmResult?.summaryText ?? fallbackSummary
  };
}

/**
 * Computes Ashtakoot 36 Guna Milan & Cosmic Compatibility directly via GPT API
 */
async function getAiKundaliMatch(user1, user2, options = {}) {
  const dob1 = user1?.dob || new Date('1998-06-15');
  const dob2 = user2?.dob || new Date('1998-08-20');

  // 1. Compute Astronomical Vedic charts for both users to provide precise Nakshatra/Moon data to GPT
  const chart1 = await calculateVedicBirthChart({
    dob: dob1,
    birthTime: user1?.birthTime || '12:00 PM',
    birthCity: user1?.birthCity || user1?.location || 'New Delhi, India',
    name: user1?.name || 'User 1'
  });

  const chart2 = await calculateVedicBirthChart({
    dob: dob2,
    birthTime: user2?.birthTime || '12:00 PM',
    birthCity: user2?.birthCity || user2?.location || 'New Delhi, India',
    name: user2?.name || 'User 2'
  });

  // 2. Local baseline Ashtakoot calculation (for reliable fallback)
  const localMatch = calculateAshtakootMatch(chart1, chart2);

  // 3. Numerology
  const mulank1 = getMulank(dob1);
  const mulank2 = getMulank(dob2);
  const bhagyank1 = getBhagyank(dob1);
  const bhagyank2 = getBhagyank(dob2);

  // 4. Default baseline fallback values
  const fallbackScore = Math.max(0, Math.min(100, Math.round((localMatch.gunasMatched / 36) * 100)));
  const fallbackNote = `Ashtakoot Kundali Match: ${localMatch.gunasMatched}/36 Gunas (${localMatch.recommendation}). Mulank ${mulank1} & ${mulank2} syncs with Bhagyank ${bhagyank1} & ${bhagyank2} for cosmic alignment.`;
  const fallbackWhy = `Ashtakoot Kundali Match: ${localMatch.gunasMatched}/36 Gunas (${localMatch.recommendation}). Life Path ${bhagyank1} & ${bhagyank2} creates cosmic resonance between ${user1?.name || 'them'} and ${user2?.name || 'them'}.`;
  const fallbackBadges = [
    `Kundali ${localMatch.gunasMatched}/36 Gunas`,
    localMatch.gunasMatched >= 24 ? 'Uttam Guna Match ✦' : 'Ashtakoot Sync',
    `Mulank ${mulank1} & ${mulank2}`
  ];

  let finalGunasMatched = localMatch.gunasMatched;
  let finalRecommendation = localMatch.recommendation;
  let finalBreakdown = localMatch.breakdown;
  let finalAstroNote = fallbackNote;
  let finalBadges = fallbackBadges;
  let finalWhyText = fallbackWhy;

  // 5. Execute Guna matching & Ashtakoot analysis via GPT API
  const systemPrompt = `You are an authentic Vedic Astrologer and Ashtakoot Kundali Milan calculation AI.
Perform full 36 Guna Ashtakoot Kundali Milan between two individuals based on their Vedic Moon Signs (Chandra Rashi), Nakshatras, Padas, and Numerology.

Calculate the 8 Kootas (Total 36 Gunas):
1. Varna (Work/Ego compatibility): 0 to 1 point
2. Vashya (Mutual attraction & control): 0 to 2 points
3. Tara (Destiny, health & longevity): 0 to 3 points
4. Yoni (Physical & biological affinity): 0 to 4 points
5. Graha Maitri (Mental & friendship harmony of Moon lords): 0 to 5 points
6. Gana (Temperament harmony - Deva, Manushya, Rakshasa): 0 to 6 points
7. Bhakoot (Emotional, romantic & family growth): 0 to 7 points
8. Nadi (Genetic & physiological health compatibility - Adi, Madhya, Antya): 0 to 8 points

Respond ONLY with a valid JSON object matching this schema:
{
  "gunasMatched": number (sum of the 8 kootas, between 0 and 36),
  "recommendation": string ("Uttam Match (Excellent)", "Madhyam Match (Good)", "Average", or "Not Recommended"),
  "breakdown": {
    "varna": number (0 to 1),
    "vashya": number (0 to 2),
    "tara": number (0 to 3),
    "yoni": number (0 to 4),
    "maitri": number (0 to 5),
    "gana": number (0 to 6),
    "bhakoot": number (0 to 7),
    "nadi": number (0 to 8)
  },
  "astroNote": string (2-3 sentences explaining their Vedic Moon sign & Numerology synergy),
  "badges": array of 2-3 short strings,
  "whyText": string (2-3 sentences explaining why they are cosmically aligned)
}`;

  const userPrompt = `Match Details:
Person 1 (${user1?.name || 'User 1'}):
- Chandra Rashi (Moon Sign): ${chart1.chandraRashi} (Lord: ${chart1.rashiSwami})
- Nakshatra: ${chart1.nakshatra} (Pada ${chart1.nakshatraPada})
- Date of Birth: ${new Date(dob1).toISOString().split('T')[0]}, Mulank: ${mulank1}, Bhagyank: ${bhagyank1}
- Birth Place: ${user1?.birthCity || 'India'}

Person 2 (${user2?.name || 'User 2'}):
- Chandra Rashi (Moon Sign): ${chart2.chandraRashi} (Lord: ${chart2.rashiSwami})
- Nakshatra: ${chart2.nakshatra} (Pada ${chart2.nakshatraPada})
- Date of Birth: ${new Date(dob2).toISOString().split('T')[0]}, Mulank: ${mulank2}, Bhagyank: ${bhagyank2}
- Birth Place: ${user2?.birthCity || 'India'}

Calculate the 36 Gunas Ashtakoot Milan and return JSON.`;

  const gptResult = await callLlmForText(systemPrompt, userPrompt);

  if (gptResult && typeof gptResult.gunasMatched === 'number' && gptResult.breakdown) {
    finalGunasMatched = Math.min(36, Math.max(0, gptResult.gunasMatched));
    finalRecommendation = gptResult.recommendation || (finalGunasMatched >= 24 ? 'Uttam Match ✦' : (finalGunasMatched >= 18 ? 'Madhyam Match' : 'Average'));
    finalBreakdown = {
      varna: typeof gptResult.breakdown.varna === 'number' ? gptResult.breakdown.varna : localMatch.breakdown.varna,
      vashya: typeof gptResult.breakdown.vashya === 'number' ? gptResult.breakdown.vashya : localMatch.breakdown.vashya,
      tara: typeof gptResult.breakdown.tara === 'number' ? gptResult.breakdown.tara : localMatch.breakdown.tara,
      yoni: typeof gptResult.breakdown.yoni === 'number' ? gptResult.breakdown.yoni : localMatch.breakdown.yoni,
      maitri: typeof gptResult.breakdown.maitri === 'number' ? gptResult.breakdown.maitri : localMatch.breakdown.maitri,
      gana: typeof gptResult.breakdown.gana === 'number' ? gptResult.breakdown.gana : localMatch.breakdown.gana,
      bhakoot: typeof gptResult.breakdown.bhakoot === 'number' ? gptResult.breakdown.bhakoot : localMatch.breakdown.bhakoot,
      nadi: typeof gptResult.breakdown.nadi === 'number' ? gptResult.breakdown.nadi : localMatch.breakdown.nadi,
    };
    finalAstroNote = gptResult.astroNote || fallbackNote;
    finalBadges = Array.isArray(gptResult.badges) && gptResult.badges.length > 0 ? gptResult.badges : fallbackBadges;
    finalWhyText = gptResult.whyText || fallbackWhy;
  }

  const score = Math.max(0, Math.min(100, Math.round((finalGunasMatched / 36) * 100)));

  return {
    score,
    gunasMatched: finalGunasMatched,
    maxGunas: 36,
    recommendation: finalRecommendation,
    breakdown: finalBreakdown,
    mulank1,
    mulank2,
    bhagyank1,
    bhagyank2,
    astroNote: finalAstroNote,
    badges: finalBadges,
    whyText: finalWhyText
  };
}

module.exports = {
  getAiVedicBirthChart,
  getAiKundaliMatch
};
