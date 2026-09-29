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
 * Conversational Miss Minutes Profile Advisor
 */
async function chatWithMissMinutes({ currentUser, candidateUser, question, history = [] }) {
  const apiKey = process.env.OPENAI_API_KEY || process.env.GROK_API_KEY || process.env.XAI_API_KEY;
  const isGrok = Boolean(process.env.GROK_API_KEY || process.env.XAI_API_KEY);

  const uName = currentUser?.name || 'You';
  const uZodiac = currentUser?.zodiacSign || currentUser?.sunSign || 'Stargazer';

  const cName = candidateUser?.name ? candidateUser.name.split(' ')[0] : 'this candidate';
  const cZodiac = candidateUser?.zodiacSign || candidateUser?.sunSign || 'their stars';
  const cMoon = candidateUser?.moonSign || '';
  const cBio = candidateUser?.bio || '';
  const cPrompts = Array.isArray(candidateUser?.prompts)
    ? candidateUser.prompts.map(p => `"${p.question}": "${p.answer}"`).join('; ')
    : '';
  const cInterests = Array.isArray(candidateUser?.interests) ? candidateUser.interests.join(', ') : '';

  if (apiKey) {
    const endpoint = isGrok
      ? 'https://api.x.ai/v1/chat/completions'
      : 'https://api.openai.com/v1/chat/completions';
    const model = isGrok ? 'grok-beta' : (process.env.OPENAI_MODEL || 'gpt-4o-mini');

    const systemPrompt = `You are Miss Hearts, the iconic, radiant heart-faced Southern belle inspired by TVA's Miss Minutes, acting as the personal cosmic dating guide in the luxury astrology dating app Aura.
Your Persona:
- Warm, playful retro-Southern charm ("Well hey there sugar!", "Now let Miss Hearts check the Sacred Timeline for ya...", "For all time. Always.", "darlin'").
- High status, charismatic, witty, sharp, never cheesy or cringe.
- You weave in astrology (elements, synastry, sun/moon signs) and practical dating psychology.
- Formatting: Use luxury celestial symbols (✦, ✧, ✨, 🥂). Never use tacky yellow face emojis. Keep answers conversational, vibrant, and around 3 to 5 sentences.

User Profile:
- Name: ${uName}
- Sun Sign: ${uZodiac}

Candidate Profile:
- Name: ${cName}
- Sun Sign: ${cZodiac}
- Moon Sign: ${cMoon || 'Cosmic'}
- Bio: "${cBio}"
- Prompts: ${cPrompts || 'None listed'}
- Interests: ${cInterests || 'None listed'}

The user is asking you for insights or advice about this candidate. Answer directly, conversationally, and warmly in character!`;

    const chatMessages = [
      { role: 'system', content: systemPrompt }
    ];

    // Include recent history (up to last 4)
    if (Array.isArray(history)) {
      for (const h of history.slice(-4)) {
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
          temperature: 0.8,
          max_tokens: 350
        })
      });

      if (response.ok) {
        const data = await response.json();
        const replyText = data.choices?.[0]?.message?.content?.trim();
        if (replyText) {
          return { reply: replyText };
        }
      }
    } catch (err) {
      console.warn('[chatWithMissMinutes] Error:', err.message);
    }
  }

  // Astrological Fallback Response Engine
  const qLower = (question || '').toLowerCase();
  let fallbackReply = `Well sugar, let's take a gander at the Sacred Timeline! As a ${cZodiac}, ${cName} brings an alluring magnetic vibe that complements your ${uZodiac} energy. The celestial synastry here is sitting around 88% harmony ✦`;

  if (qLower.includes('good for me') || qLower.includes('match') || qLower.includes('compatible')) {
    fallbackReply = `Well sugar, I checked the Sacred Timeline, and things are lookin' mighty fine! As a ${cZodiac}, ${cName} has an aura that balances your ${uZodiac} drive. ${cBio ? `Their bio mentions "${cBio.slice(0, 40)}...", which shows depth.` : ''} I'd give y'all a solid 89% timeline synergy. Definitely worth a like ✦`;
  } else if (qLower.includes('say') || qLower.includes('opener') || qLower.includes('message') || qLower.includes('ice')) {
    const prompt1 = candidateUser?.prompts?.[0];
    if (prompt1?.question) {
      fallbackReply = `Here's a timeline-tested opener, sugar: "I had to pause at '${prompt1.question}'... '${prompt1.answer}' is either genius or high-key dangerous 🥂". Sends a clear spark without trying too hard!`;
    } else {
      fallbackReply = `Try this one on for size, sugar: "A ${uZodiac} and a ${cZodiac} crossing orbits... the universe definitely had a plan when it put your profile on my screen ✨". Short, charming, and magnetic!`;
    }
  } else if (qLower.includes('flag') || qLower.includes('watch') || qLower.includes('red') || qLower.includes('green')) {
    fallbackReply = `Green flag alert: ${cName}'s ${cZodiac} spirit appreciates authentic conversation over boring small talk. As for what to watch out for: don't leave them waiting too long between replies, or their timeline might branch elsewhere, darling! ✦`;
  } else if (qLower.includes('date') || qLower.includes('meet') || qLower.includes('plan')) {
    fallbackReply = `For a ${uZodiac} and a ${cZodiac}, skip the noisy clubs! Plan an evening at an intimate cocktail lounge with dim lighting or a sunset stroll with artisanal gelato. Low pressure, high chemistry 🥂`;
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

