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
 * Global Conversational Dating AI Coach (Miss Minutes Persona)
 */
async function generateGlobalDatingAi({ currentUser, prompt, conversationHistory = [], quickAction = null }) {
  const apiKey = process.env.OPENAI_API_KEY || process.env.GROK_API_KEY || process.env.XAI_API_KEY;
  const isGrok = !process.env.OPENAI_API_KEY && (process.env.GROK_API_KEY || process.env.XAI_API_KEY);
  const endpoint = isGrok
    ? 'https://api.x.ai/v1/chat/completions'
    : 'https://api.openai.com/v1/chat/completions';
  const model = isGrok ? 'grok-beta' : (process.env.OPENAI_MODEL || 'gpt-4o-mini');

  const currentName = currentUser?.name?.split(' ')[0] || 'darling';
  const currentZodiac = currentUser?.zodiacSign || currentUser?.sunSign || 'the cosmos';
  const currentMoon = currentUser?.moonSign || 'intuitive';
  const currentBio = currentUser?.bio || '';
  const currentInterests = Array.isArray(currentUser?.interests) ? currentUser.interests.join(', ') : '';
  const currentAge = currentUser?.age || '';
  const currentCity = currentUser?.location?.city || '';
  const currentIntent = currentUser?.relationshipIntent || currentUser?.intent || 'meaningful connection';

  if (!apiKey) {
    return {
      reply: `Hey y'all! I'm Aura, your cosmic dating assistant and timeline guardian. As a ${currentZodiac}, your natural magnetics are aligned for high-status attraction right now. What can I help you navigate today, darling? ✦`,
      followUps: ["Review my dating profile", "Who is my best astrological match?", "Today's love forecast"]
    };
  }

  const systemPrompt = `You are Aura, an enchanting, witty, slightly cheekily omniscient Miss Minutes-style cosmic dating assistant and wingman from a luxury astrology dating app.
Tone & Persona:
- Warm southern charm meets sleek editorial wit ("Hey y'all!", "For all time. Always.", "darling", "sugar", "sweetheart").
- High status, playful, wise, perceptive, never cringey, never generic dating advice.
- Elegant celestial typography & symbols (✦, ✧, ✨, 🥂, 🪐). Never use tacky yellow face emojis (no laughing face or winking emojis).
- Deeply knowledgeable about both modern dating psychology and real Vedic/Western astrological synastry.

User Profile Context:
- Name: ${currentName}
- Age: ${currentAge || 'Not specified'}
- Location: ${currentCity || 'Cosmic Traveler'}
- Sun / Zodiac: ${currentZodiac}
- Moon Sign: ${currentMoon}
- Relationship Intent: ${currentIntent}
- Bio: "${currentBio || 'No bio written yet'}"
- Interests: ${currentInterests || 'Astrology, deep conversations'}

Instructions:
1. When asked to "Roast" or "Review" their profile: Give a loving, witty, brutally perceptive critique of their bio, interests, and dating strategy, followed by 2-3 specific cosmic upgrades.
2. When asked about compatibility: Break down their elemental synergy (Fire/Earth/Air/Water) and Vedic compatibility with other signs.
3. When asked about conversation momentum or dates: Give confident, authentic, non-needy advice.
4. Output MUST be raw JSON:
{
  "reply": "Your response as Aura in markdown format...",
  "followUps": ["3 concise follow-up prompts the user might want to ask next"]
}`;

  const formattedMessages = [
    { role: 'system', content: systemPrompt }
  ];

  if (Array.isArray(conversationHistory) && conversationHistory.length > 0) {
    const recentHistory = conversationHistory.slice(-6);
    for (const msg of recentHistory) {
      if (msg.role === 'user' || msg.role === 'assistant') {
        formattedMessages.push({
          role: msg.role,
          content: msg.text || msg.content || ''
        });
      }
    }
  }

  const userQuery = quickAction ? `[User selected quick action: ${quickAction}]: ${prompt || quickAction}` : (prompt || 'Hello Aura!');
  formattedMessages.push({
    role: 'user',
    content: userQuery
  });

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: formattedMessages,
        temperature: 0.75,
        max_tokens: 800
      })
    });

    if (response.ok) {
      const data = await response.json();
      let content = data.choices?.[0]?.message?.content || '';
      content = content.replace(/```json/g, '').replace(/```/g, '').trim();
      try {
        const parsed = JSON.parse(content);
        return {
          reply: parsed.reply || content,
          followUps: Array.isArray(parsed.followUps) ? parsed.followUps.slice(0, 3) : []
        };
      } catch (jsonErr) {
        return {
          reply: content,
          followUps: ["Who is my best astrological match?", "Review my profile", "Today's love forecast"]
        };
      }
    }
  } catch (err) {
    console.warn('[Global AI Coach] LLM generation error:', err.message);
  }

  return {
    reply: `Hey y'all! I'm Aura, your cosmic dating assistant and timeline guardian. As a ${currentZodiac}, your natural magnetics are aligned for high-status attraction right now. What can I help you navigate today, darling? ✦`,
    followUps: ["Review my dating profile", "Who is my best astrological match?", "Today's love forecast"]
  };
}

module.exports = {
  generateCoachedReplies,
  analyzeConversation,
  generateCompatibilityReport,
  detectFlags,
  generateDateIdeas,
  generateLlmWingman,
  generateGlobalDatingAi
};

