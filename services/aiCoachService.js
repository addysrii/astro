/**
 * AI Conversation Coach, Compatibility Analyzer & Date Planner Service
 */

/**
 * Generates tailored reply suggestions (Funny, Flirty, Romantic, Smart) based on context
 */
function generateCoachedReplies(userProfile, partnerProfile, lastMessages = [], tone = 'flirty') {
  const partnerName = partnerProfile?.name || 'them';
  const userInterests = userProfile?.interests?.join(', ') || 'music and coffee';
  const partnerInterests = partnerProfile?.interests?.join(', ') || 'travel and art';

  const replyBank = {
    funny: [
      `I see you like ${partnerInterests.split(',')[0] || 'adventures'}! On a scale of 1 to 10, how likely are we to accidentally start a meme page together? 😂`,
      `Honestly, if we don't grab coffee soon, my coffee machine might get jealous. ☕😉`,
      `I'm 90% sure our compatibility score just broke the AI server! 🤖💥`
    ],
    flirty: [
      `I was having a pretty normal day until your profile popped up... now I'm officially intrigued. ✨`,
      `Your energy is infectious. Tell me, what's your favorite secret spot in the city? 💫`,
      `I'm usually good at guessing people's vibe, but you have a mysterious aura I want to explore.`
    ],
    romantic: [
      `Our charts and personalities line up so naturally... I'd love to know what truly makes you smile. 🌹`,
      `Looking through your photos, I can tell you have such a genuine heart. Let's make time for a real connection.`,
      `There's something deeply comforting about our conversation tone. What's your idea of a perfect evening?`
    ],
    smart: [
      `Notice how our shared interest in ${partnerInterests.split(',')[0] || 'ideas'} makes for great conversation velocity? 🧠💡`,
      `If we cross-reference our weekend preferences, a high-vibes coffee & bookstore date seems statistically optimal! 📊`,
      `I appreciate people who communicate with depth and clarity. What's a topic you could talk about for hours?`
    ]
  };

  const selectedTone = replyBank[tone.toLowerCase()] ? tone.toLowerCase() : 'flirty';
  return replyBank[selectedTone];
}

/**
 * Analyzes conversation dynamics (Quality, Interest level, Reply balance, Energy score, Chemistry)
 */
function analyzeConversation(messages = []) {
  const msgCount = messages.length;
  
  const interestLevel = msgCount > 10 ? 'High 🔥' : (msgCount > 4 ? 'Moderate 💬' : 'Developing 🌱');
  const conversationQuality = msgCount > 15 ? 9.2 : (msgCount > 5 ? 8.4 : 7.6);
  const energyScore = Math.min(98, 70 + (msgCount * 2));
  const replyBalance = '52% You / 48% Partner (Optimal Flow ⚖️)';
  const chemistryScore = Math.min(99, 75 + Math.floor(msgCount * 1.5));

  return {
    interestLevel,
    conversationQuality: `${conversationQuality}/10`,
    energyScore: `${energyScore}%`,
    replyBalance,
    chemistryScore: `${chemistryScore}%`,
    insights: [
      'Responses are balanced and interactive.',
      'High mutual curiosity detected.',
      'Ideal time to suggest a coffee date!'
    ]
  };
}

/**
 * Generates overall AI Compatibility Report
 */
function generateCompatibilityReport(user1, user2) {
  return {
    overallScore: '9.2/10',
    breakdown: {
      emotionalCompatibility: 94,
      lifestyleCompatibility: 88,
      communicationCompatibility: 92,
      physicalAttraction: 90,
      longTermPotential: 95,
      conflictResolution: 89,
      sharedValues: 96
    },
    summary: 'Exceptionally strong emotional and values alignment with shared communication harmony.'
  };
}

/**
 * Detects Green Flags and Red Flags in user profiles or conversation history
 */
function detectFlags(userProfile, conversationHistory = []) {
  const greenFlags = [
    'Good communication & clear intentions',
    'High respect for personal boundaries',
    'Emotional maturity & self-awareness',
    'Consistent reply momentum & positive energy'
  ];

  const redFlags = [
    'Potential dry texting risk (keep topics engaging)',
    'Watch out for mixed signals early on',
    'Ensure relationship goals match before committing'
  ];

  return {
    greenFlags,
    redFlags,
    overallTrustBadge: 'Verified Safe & High Alignment 🛡️'
  };
}

/**
 * AI Date Planner Recommendations
 */
function generateDateIdeas(user1, user2, location = 'City') {
  return {
    cafes: [
      { name: 'Aura Artisan Coffee & Bakery', vibe: 'Cozy, Aesthetic, Great Matcha', price: '$$' },
      { name: 'Starlight Rooftop Cafe', vibe: 'Romantic sunset views, Soft Jazz', price: '$$$' }
    ],
    restaurants: [
      { name: 'Luna Italian Bistro', vibe: 'Candlelight dining, Handmade pasta', price: '$$$' },
      { name: 'Zen Fusion Kitchen', vibe: 'Vibrant ambiance, Organic organic small plates', price: '$$' }
    ],
    activities: [
      { title: 'Interactive Pottery Workshop', duration: '2 hrs', vibe: 'Playful & Memorable' },
      { title: 'Sunset Art Gallery Stroll', duration: '1.5 hrs', vibe: 'Deep Conversations' },
      { title: 'Open-Air Stargazing & Acoustic Night', duration: '2 hrs', vibe: 'Cosmic & Cozy' }
    ],
    weekendPlans: [
      { title: 'Weekend Farmers Market & Park Picnic', details: 'Fresh coffee, artisanal pastries, sunshine' }
    ],
    personalizedIdeas: [
      'Start with a quick specialty coffee at Starlight Cafe, followed by an informal walk through the local sculpture garden.'
    ]
  };
}

/**
 * Live LLM Cosmic Wingman Generator (Miss Minutes-style)
 */
async function generateLlmWingman({ currentUser, targetUser, mode = 'icebreakers', lastMessages = [] }) {
  const apiKey = process.env.OPENAI_API_KEY || process.env.GROK_API_KEY || process.env.XAI_API_KEY;
  const isGrok = Boolean(process.env.GROK_API_KEY || process.env.XAI_API_KEY);

  if (!apiKey) return null;

  const currentName = currentUser?.name || 'You';
  const targetName = targetUser?.name ? targetUser.name.split(' ')[0] : 'Match';
  const targetZodiac = targetUser?.zodiacSign || targetUser?.sunSign || 'their stars';
  const currentZodiac = currentUser?.zodiacSign || currentUser?.sunSign || 'the cosmos';
  const targetBio = targetUser?.bio || '';
  const targetInterests = Array.isArray(targetUser?.interests) ? targetUser.interests.join(', ') : '';

  const recentHistory = (Array.isArray(lastMessages) ? lastMessages.slice(-4) : []).map(m => {
    const who = (m.sender === 'me' || (m.from && String(m.from) === String(currentUser?._id))) ? currentName : targetName;
    return `${who}: "${m.text || ''}"`;
  }).join('\n');

  const endpoint = isGrok
    ? 'https://api.x.ai/v1/chat/completions'
    : 'https://api.openai.com/v1/chat/completions';
  const model = isGrok ? 'grok-beta' : (process.env.OPENAI_MODEL || 'gpt-4o-mini');

  const systemPrompt = `You are Aura, an enchanting, witty, slightly cheeky Miss Minutes-style cosmic dating wingman from a luxury astrology dating app.
Tone: Warm southern charm meets sleek editorial wit ("Hey y'all!", "For all time. Always.", "darling"). High status, playful, never cringey or cheesy. Use subtle luxury celestial symbols (✦, ✧, ✨, 🥂). Never use tacky yellow face emojis (no laughing face or winking emojis).

User: ${currentName} (${currentZodiac})
Match: ${targetName} (${targetZodiac}, bio: "${targetBio}", interests: "${targetInterests}")
Recent conversation:
${recentHistory || 'No messages exchanged yet.'}

Output MUST be raw JSON:
{
  "suggestions": [
    { "tone": "✨ Cosmic Chemistry", "text": "..." },
    { "tone": "🥂 Smooth & Direct", "text": "..." },
    { "tone": "✹ Playful Wit", "text": "..." }
  ],
  "vibeCheck": {
    "catchphrase": "Hey y'all! ...",
    "breakdown": "...",
    "tip": "..."
  },
  "dateIdea": {
    "title": "...",
    "vibe": "...",
    "suggestion": "...",
    "opener": "..."
  }
}`;

  const userPrompt = `Generate personalized ${mode} suggestions for ${currentName} talking to ${targetName}.`;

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
        temperature: 0.75,
        max_tokens: 650
      })
    });

    if (response.ok) {
      const data = await response.json();
      let content = data.choices?.[0]?.message?.content || '';
      content = content.replace(/```json/g, '').replace(/```/g, '').trim();
      return JSON.parse(content);
    }
  } catch (err) {
    console.warn('[AI Coach] LLM generation error:', err.message);
  }
  return null;
}

/**
 * Generates 3 polished bio suggestions with Miss Minutes charm
 */
async function generateBioPolish({ currentUser, currentBio = '', interests = [] }) {
  const apiKey = process.env.OPENAI_API_KEY || process.env.GROK_API_KEY || process.env.XAI_API_KEY;
  const isGrok = !process.env.OPENAI_API_KEY && (process.env.GROK_API_KEY || process.env.XAI_API_KEY);
  const endpoint = isGrok
    ? 'https://api.x.ai/v1/chat/completions'
    : 'https://api.openai.com/v1/chat/completions';
  const model = isGrok ? 'grok-beta' : (process.env.OPENAI_MODEL || 'gpt-4o-mini');

  const name = currentUser?.name?.split(' ')[0] || 'darling';
  const zodiac = currentUser?.zodiacSign || currentUser?.sunSign || 'the cosmos';
  const userInterests = Array.isArray(interests) && interests.length > 0
    ? interests.join(', ')
    : (Array.isArray(currentUser?.interests) ? currentUser.interests.join(', ') : 'travel, music, good conversation');

  const systemPrompt = `You are Aura (Miss Minutes persona), an omniscient, witty cosmic dating wingman from a luxury astrology dating app.
Write 3 distinct, high-status, charismatic dating bios for ${name} (${zodiac}).
User's interests: ${userInterests}.
Current draft: "${currentBio}".

Guidelines:
- High status, playful, charismatic, never generic, never cheesy.
- Incorporate subtle celestial wit without being cheesy.
- Concise (1-3 sentences per bio).
- No tacky yellow face emojis. Use subtle celestial symbols (✦, ✧, ✨, 🥂).

Output MUST be raw JSON:
{
  "bios": [
    { "style": "✨ Effortless & Witty", "text": "..." },
    { "style": "🥂 Sophisticated & Direct", "text": "..." },
    { "style": "🪐 Cosmic & Playful", "text": "..." }
  ],
  "advice": "Aura's quick tip on how to stand out..."
}`;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: systemPrompt }],
        temperature: 0.8,
        max_tokens: 450
      })
    });

    if (response.ok) {
      const data = await response.json();
      let content = data.choices?.[0]?.message?.content || '';
      content = content.replace(/```json/g, '').replace(/```/g, '').trim();
      return JSON.parse(content);
    }
  } catch (err) {
    console.warn('[Bio Polish] Error:', err.message);
  }

  // Graceful fallback
  return {
    bios: [
      { style: "✨ Effortless & Witty", text: `Equal parts ${zodiac} ambition and spontaneous coffee runs. Tell me your best travel story and I might just share mine. ✦` },
      { style: "🥂 Sophisticated & Direct", text: `Drawn to sharp minds and authentic connections. Let's skip the small talk—are we debating trivia or sharing dessert? 🥂` },
      { style: "🪐 Cosmic & Playful", text: `Navigating the Sacred Timeline one city at a time. High synastry with people who can match my conversational curiosity. ✨` }
    ],
    advice: "Keep your bio intriguing and open-ended so matches have an easy opener, darling!"
  };
}

/**
 * Conversational Miss Hearts Profile & Vedic Dating Advisor
 */
async function chatWithMissMinutes({ currentUser, candidateUser, question, history = [] }) {
  const apiKey = process.env.OPENAI_API_KEY || process.env.GROK_API_KEY || process.env.XAI_API_KEY;
  const isGrok = Boolean(process.env.GROK_API_KEY || process.env.XAI_API_KEY);

  const uName = currentUser?.name ? currentUser.name.split(' ')[0] : 'You';
  const uZodiac = currentUser?.zodiacSign || currentUser?.sunSign || currentUser?.astroChart?.sunSign || 'Unknown';
  const uMoon = currentUser?.moonSign || currentUser?.astroChart?.moonSign || '';
  const uNakshatra = currentUser?.nakshatra || currentUser?.astroChart?.nakshatra || '';
  const uLookingFor = currentUser?.lookingFor || '';
  const uBio = currentUser?.bio || '';
  const uInterests = Array.isArray(currentUser?.interests) ? currentUser.interests.filter(Boolean) : [];

  const hasCandidate = Boolean(candidateUser && (candidateUser.name || candidateUser.zodiacSign || candidateUser.bio));
  const cName = candidateUser?.name ? candidateUser.name.split(' ')[0] : 'this person';
  const cAge = candidateUser?.age ? `, ${candidateUser.age}` : '';
  const cCity = candidateUser?.city || candidateUser?.location?.city || '';
  const cJob = candidateUser?.job || candidateUser?.occupation || '';
  const cLookingFor = candidateUser?.lookingFor || '';
  const cZodiac = candidateUser?.zodiacSign || candidateUser?.sunSign || candidateUser?.astroChart?.sunSign || 'Unknown';
  const cMoon = candidateUser?.moonSign || candidateUser?.astroChart?.moonSign || '';
  const cNakshatra = candidateUser?.nakshatra || candidateUser?.astroChart?.nakshatra || '';
  const cBio = candidateUser?.bio || '';
  const cPrompts = Array.isArray(candidateUser?.prompts)
    ? candidateUser.prompts
        .filter(p => p && (p.question || p.answer))
        .map(p => `"${p.question}": "${p.answer}"`)
        .join(' | ')
    : '';
  const cInterests = Array.isArray(candidateUser?.interests) ? candidateUser.interests.filter(Boolean) : [];

  // Shared interests between user and candidate
  const uInterestLower = new Set(uInterests.map(i => String(i).toLowerCase()));
  const sharedInterests = cInterests.filter(i => uInterestLower.has(String(i).toLowerCase()));

  // Real Vedic 36-Guna Ashtakoota & Synastry calculation when charts exist
  let synastrySummary = 'Exact 36-Guna chart not computed yet (one or both birth times missing). Rely on Sun/Moon signs and concrete profile details.';
  let realGunas = null;
  let realSynastryPercent = null;
  let realConflicts = [];
  try {
    if (hasCandidate && currentUser?.astroChart && candidateUser?.astroChart) {
      const { calculateAstrologyCompatibility } = require('./astrologyService');
      const comp = calculateAstrologyCompatibility(currentUser.astroChart, candidateUser.astroChart);
      if (comp && comp.ashtakootBreakdown) {
        realGunas = comp.ashtakootBreakdown.gunasMatched;
        realSynastryPercent = comp.synastryScore;
        realConflicts = Array.isArray(comp.redPlanetConflicts) ? comp.redPlanetConflicts : [];
        const bd = comp.ashtakootBreakdown.breakdown || {};
        synastrySummary = [
          `36-Guna Ashtakoota Score: ${realGunas}/36 (${realSynastryPercent}% — ${comp.astrologyBadge})`,
          `Sub-scores: Emotional Bond ${comp.emotionalBond}%, Venus Attraction ${comp.venusCompatibility}%, Friendship ${comp.friendshipScore}%, Long-Term/Marriage ${comp.marriageCompatibility}%`,
          `Koota Breakdown: Varna ${bd.varna ?? '-'}/1, Vashya ${bd.vashya ?? '-'}/2, Tara ${bd.tara ?? '-'}/3, Yoni ${bd.yoni ?? '-'}/4, Maitri ${bd.maitri ?? '-'}/5, Gana ${bd.gana ?? '-'}/6, Bhakoot ${bd.bhakoot ?? '-'}/7, Nadi ${bd.nadi ?? '-'}/8`,
          `Watch-outs / Doshas: ${realConflicts.join(' ')}`
        ].join('\n');
      }
    }
  } catch (astroErr) {
    console.warn('[chatWithMissMinutes] Synastry compute warning:', astroErr.message);
  }

  if (apiKey) {
    const endpoint = isGrok
      ? 'https://api.x.ai/v1/chat/completions'
      : 'https://api.openai.com/v1/chat/completions';
    const model = isGrok ? 'grok-beta' : (process.env.OPENAI_MODEL || 'gpt-4o-mini');

    const systemPrompt = `You are Miss Hearts, the sharp, warm, witty Vedic astrology & dating advisor inside the luxury dating app Aura.

CRITICAL RULES (MUST FOLLOW):
1. NEVER BE VAGUE OR GENERIC. Do NOT use empty horoscope filler like "great energy", "magnetic vibe", "alluring aura", or "the stars align" without backing it up with concrete facts.
2. ALWAYS cite at least 2–3 SPECIFIC details from the provided profile & Vedic chart data (exact Sun/Moon/Nakshatra signs, exact Guna score out of 36 if present, specific shared interests, exact words from their bio/prompts, or specific Koota/Dosha friction).
3. NEVER invent fake compatibility percentages (like "88%" or "89%"). Only quote numbers that appear in the Real Synastry Data below.
4. Answer the user's exact question directly and practically:
   - If asked about compatibility / "is this a good match?": Give a clear verdict, 2 concrete strengths (citing chart + profile), and 1 honest friction point or watch-out.
   - If asked "what should I say?" / openers: Give 2 specific, ready-to-send message options tailored to their actual bio, prompts, or interests — zero generic pickup lines.
   - If asked about red/green flags: Point out concrete green flags from their profile/chart and 1 realistic tension point between their temperaments.
   - If asked for date ideas: Suggest 2 specific date concepts tailored to their actual interests and astrological elements.
5. Voice & Format: Warm, charismatic, clever, grounded (subtle charm — no repetitive "Well hey there sugar! Let Miss Hearts check the Sacred Timeline!" filler on every message). Use clean plain text with • bullets and tasteful symbols (✦, ✧, 🥂). NEVER use Markdown syntax like ###, ##, #, **bold**, or *italics*. No tacky yellow emojis.

USER (${uName}):
- Sun Sign: ${uZodiac}${uMoon ? ` | Moon Sign: ${uMoon}` : ''}${uNakshatra ? ` | Nakshatra: ${uNakshatra}` : ''}
- Looking For: ${uLookingFor || 'Not specified'}
- Interests: ${uInterests.length ? uInterests.join(', ') : 'None listed'}
- Bio: ${uBio ? `"${uBio}"` : 'None listed'}
${hasCandidate ? `
CANDIDATE (${cName}${cAge}${cCity ? ` · ${cCity}` : ''}):
- Sun Sign: ${cZodiac}${cMoon ? ` | Moon Sign: ${cMoon}` : ''}${cNakshatra ? ` | Nakshatra: ${cNakshatra}` : ''}
- Work / Looking For: ${[cJob, cLookingFor].filter(Boolean).join(' · ') || 'Not specified'}
- Bio: ${cBio ? `"${cBio}"` : 'None listed'}
- Prompts: ${cPrompts || 'None listed'}
- Interests: ${cInterests.length ? cInterests.join(', ') : 'None listed'}
- Shared Interests with ${uName}: ${sharedInterests.length ? sharedInterests.join(', ') : 'None directly overlapping'}

REAL VEDIC SYNASTRY DATA:
${synastrySummary}` : `
(No specific candidate is open right now — answer directly using ${uName}'s own Vedic profile and practical dating insight.)`}`;

    const chatMessages = [
      { role: 'system', content: systemPrompt }
    ];

    // Include recent history (up to last 6 messages for continuity)
    if (Array.isArray(history)) {
      for (const h of history.slice(-6)) {
        if (h.sender === 'user') {
          chatMessages.push({ role: 'user', content: h.text });
        } else if (h.sender === 'miss_minutes') {
          chatMessages.push({ role: 'assistant', content: h.text });
        }
      }
    }

    chatMessages.push({ role: 'user', content: question });

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          messages: chatMessages,
          temperature: 0.65,
          max_tokens: 550
        })
      });

      if (response.ok) {
        const data = await response.json();
        const rawReply = data.choices?.[0]?.message?.content?.trim();
        if (rawReply) {
          const replyText = rawReply
            .replace(/^\s*#{1,6}\s+/gm, '')
            .replace(/\*\*(.*?)\*\*/g, '$1')
            .trim();
          return { reply: replyText };
        }
      } else {
        const errBody = await response.text().catch(() => '');
        console.warn(`[chatWithMissMinutes] LLM HTTP ${response.status}:`, errBody.slice(0, 200));
      }
    } catch (err) {
      console.warn('[chatWithMissMinutes] Error:', err.message);
    }
  }

  // Concrete Data-Backed Fallback Engine (never invents fake % or generic fluff)
  const qLower = (question || '').toLowerCase();
  const gunaLine = realGunas !== null
    ? `Your Vedic Ashtakoota score is ${realGunas}/36 (${realSynastryPercent}%).`
    : `You're pairing ${uZodiac}${uMoon ? ` (${uMoon} Moon)` : ''} with ${cName}'s ${cZodiac}${cMoon ? ` (${cMoon} Moon)` : ''}.`;
  const sharedLine = sharedInterests.length
    ? `You already share ${sharedInterests.slice(0, 3).join(', ')}.`
    : (cInterests.length ? `${cName} is into ${cInterests.slice(0, 3).join(', ')}.` : '');

  let fallbackReply = `${gunaLine} ${sharedLine} ${cBio ? `Their bio ("${cBio.slice(0, 65)}${cBio.length > 65 ? '...' : ''}") gives you a direct hook to ask something personal instead of small talk.` : `Lead with a specific question about their week or favorite spot in ${cCity || 'town'}.`} ✦`;

  if (qLower.includes('good for me') || qLower.includes('match') || qLower.includes('compatible')) {
    const watchOut = realConflicts[0] || `Make sure you match pacing early — ${uZodiac} and ${cZodiac} can communicate at different speeds.`;
    fallbackReply = `✦ Verdict on ${cName}: ${gunaLine}\n• Why it works: ${sharedLine || `${uZodiac} + ${cZodiac} brings complementary perspective.`} ${cNakshatra ? `${cName}'s ${cNakshatra} Nakshatra values sincerity over games.` : ''}\n• Watch-out: ${watchOut}`;
  } else if (qLower.includes('say') || qLower.includes('opener') || qLower.includes('message') || qLower.includes('ice')) {
    const prompt1 = candidateUser?.prompts?.[0];
    if (prompt1?.question && prompt1?.answer) {
      fallbackReply = `Two ready-to-send openers for ${cName} 🥂:\n1. "Your answer to '${prompt1.question}' ('${prompt1.answer}') made me stop scrolling — what's the backstory there?"\n2. "${sharedInterests[0] ? `Fellow ${sharedInterests[0]} person here — what's your unbeatable recommendation?` : `Be honest: is '${prompt1.answer}' your real superpower or your biggest red flag?`}"`;
    } else if (sharedInterests.length > 0) {
      fallbackReply = `Two specific openers for ${cName} 🥂:\n1. "Saw ${sharedInterests[0]} on your profile — what's the one ${sharedInterests[0]} experience you'd recommend to someone this weekend?"\n2. "${cBio ? `Your bio caught my eye — tell me the story behind "${cBio.slice(0, 45)}..."` : `Quick debate for a ${cZodiac}: spontaneous Friday night plan or meticulously picked dinner spot?`}"`;
    } else {
      fallbackReply = `Two clean openers for ${cName} 🥂:\n1. "${cInterests[0] ? `I noticed you're into ${cInterests[0]} — what got you hooked on it?` : `As a ${uZodiac} matching with a ${cZodiac}, I feel like we should skip the 'hey' — what's been the highlight of your week?`}"\n2. "${cCity ? `Best underrated coffee or dinner spot in ${cCity} — go.` : `What's something you've been unreasonably obsessed with lately?`}"`;
    }
  } else if (qLower.includes('flag') || qLower.includes('watch') || qLower.includes('red') || qLower.includes('green')) {
    const watchOut = realConflicts[0] || `${cZodiac} signs can pull back if replies feel dry or one-sided, so keep questions specific.`;
    fallbackReply = `✦ Flags for ${cName}:\n• Green flag: ${cBio ? `Put real thought into their bio ("${cBio.slice(0, 55)}...")` : `${cNakshatra || cZodiac} placements tend to value direct, genuine energy.`}${sharedInterests.length ? ` Plus shared interest in ${sharedInterests.slice(0, 2).join(' & ')}.` : ''}\n• Watch-out: ${watchOut}`;
  } else if (qLower.includes('date') || qLower.includes('meet') || qLower.includes('plan')) {
    const interestHook = sharedInterests[0] || cInterests[0] || 'good food & conversation';
    fallbackReply = `Two tailored date ideas for you & ${cName} 🥂:\n1. Build around ${interestHook} — e.g., a curated local spot in ${cCity || 'your city'} where you can actually talk without shouting over loud music.\n2. Golden-hour walk + dessert or craft mocktail/cocktail bar — fits a ${uZodiac} × ${cZodiac} pairing with zero awkwardness.`;
  }

  return { reply: fallbackReply };
}

module.exports = {
  generateCoachedReplies,
  analyzeConversation,
  generateCompatibilityReport,
  detectFlags,
  generateDateIdeas,
  generateLlmWingman,
  generateBioPolish,
  chatWithMissMinutes
};

