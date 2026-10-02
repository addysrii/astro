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
  const systemPrompt = `You are an elite, perceptive Vedic Astrologer AI specializing in emotional psychology and romantic synastry.
Given the calculated astronomical Vedic birth chart placements (Moon sign, Sun sign, Ascendant, and Nakshatra), generate an intimate, profound 2-3 sentence astrological insight focused specifically on the user's emotional personality, heart space, and how they love and connect in romantic relationships.
Avoid generic clichés. Make it emotionally authentic, warm, and deeply illuminating.

Respond ONLY with a JSON object:
{
  "summaryText": string (2-3 sentences illuminating their emotional heart and romantic devotion)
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
    nakshatraIndex: chart.nakshatraIndex,
    nakshatraPada: chart.nakshatraPada,
    hasExactBirthTime: chart.hasExactBirthTime,
    chartType: chart.chartType,
    lagna: chart.lagna,
    lagnaIndex: chart.lagnaIndex,
    lagnaDegree: chart.lagnaDegree,
    lagnaDegreeFormatted: chart.lagnaDegreeFormatted,
    lagnaNakshatra: chart.lagnaNakshatra,
    lagnaNakshatraPada: chart.lagnaNakshatraPada,
    lagnaLord: chart.lagnaLord,
    rashiSwami: chart.rashiSwami,
    tattva: chart.tattva,
    symbol: chart.symbol,
    primaryZodiacSign: chart.primaryZodiacSign || chart.chandraRashi,
    mulank,
    bhagyank,
    namank,
    planets: chart.planets,
    mangalDosha: chart.mangalDosha,
    dashaInfo: chart.dashaInfo,
    elementBalance: chart.elementBalance,
    calculationMeta: chart.calculationMeta,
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
  const localMatch = calculateAshtakootMatch(chart1, chart2, {
    gender1: user1?.gender,
    gender2: user2?.gender
  });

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

  // 5. Execute AI analysis & interpretation via GPT API based on authentic astrological parameters
  const systemPrompt = `You are an authentic Vedic Astrologer and Ashtakoot Synastry analyst.
You will receive the precise astronomical Vedic Moon Signs, Nakshatras, Numerology, and calculated 36 Guna Ashtakoot match between two individuals.

Provide a personalized, insightful astrological synastry interpretation.

Respond ONLY with a valid JSON object matching this schema:
{
  "recommendation": string ("Uttam Match ✦", "Madhyam Match", "Average", or "Needs Remedy"),
  "astroNote": string (2-3 sentences explaining their Vedic Moon sign harmony, Lord relationship, and Numerology resonance),
  "badges": array of 2-3 short distinctive tags (e.g. ["Moon Harmony ☽", "Deva Gana Sync", "Nadi Synergy"]),
  "whyText": string (2-3 sentences explaining their unique cosmic strengths and relationship dynamics)
}`;

  const userPrompt = `Match Details:
Person 1 (${user1?.name || 'Person 1'}):
- Chandra Rashi (Moon Sign): ${chart1.chandraRashi} (Lord: ${chart1.rashiSwami})
- Nakshatra: ${chart1.nakshatra} (Pada ${chart1.nakshatraPada})
- Date of Birth: ${new Date(dob1).toISOString().split('T')[0]}, Mulank: ${mulank1}, Bhagyank: ${bhagyank1}
- Birth Place: ${user1?.birthCity || user1?.location || 'India'}

Person 2 (${user2?.name || 'Person 2'}):
- Chandra Rashi (Moon Sign): ${chart2.chandraRashi} (Lord: ${chart2.rashiSwami})
- Nakshatra: ${chart2.nakshatra} (Pada ${chart2.nakshatraPada})
- Date of Birth: ${new Date(dob2).toISOString().split('T')[0]}, Mulank: ${mulank2}, Bhagyank: ${bhagyank2}
- Birth Place: ${user2?.birthCity || user2?.location || 'India'}

Calculated Ashtakoot Milan:
- Total Gunas: ${localMatch.gunasMatched} / 36
- Kootas Breakdown: Varna ${localMatch.breakdown.varna}/1, Vashya ${localMatch.breakdown.vashya}/2, Tara ${localMatch.breakdown.tara}/3, Yoni ${localMatch.breakdown.yoni}/4, Graha Maitri ${localMatch.breakdown.maitri}/5, Gana ${localMatch.breakdown.gana}/6, Bhakoot ${localMatch.breakdown.bhakoot}/7, Nadi ${localMatch.breakdown.nadi}/8

Generate the personalized synastry insights and return JSON.`;

  const gptResult = await callLlmForText(systemPrompt, userPrompt);

  if (gptResult) {
    if (gptResult.recommendation) finalRecommendation = gptResult.recommendation;
    if (gptResult.astroNote) finalAstroNote = gptResult.astroNote;
    if (Array.isArray(gptResult.badges) && gptResult.badges.length > 0) finalBadges = gptResult.badges;
    if (gptResult.whyText) finalWhyText = gptResult.whyText;
  }

  const score = Math.max(0, Math.min(100, Math.round((finalGunasMatched / 36) * 100)));

  return {
    score,
    gunasMatched: finalGunasMatched,
    maxGunas: 36,
    recommendation: finalRecommendation,
    breakdown: finalBreakdown,
    doshaInfo: localMatch.doshaInfo,
    astronomicalDetails: localMatch.astronomicalDetails,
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
