import { GoogleGenAI, Type } from "@google/genai";

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.error("GEMINI_API_KEY is not set in the environment.");
}

const ai = new GoogleGenAI({ apiKey: apiKey || "" });

export async function generateMasteryRoadmap(platform: 'youtube' | 'instagram' | 'both', currentLevel: string) {
  const model = "gemini-3.1-pro-preview";
  const prompt = `
    You are a world-class SEO mentor specializing in the Indian market. 
    Create a personalized 5-step mastery roadmap for a ${currentLevel} content creator on ${platform} in India.
    The goal is to take them from their current state to "Master" level with hyper-focused, actionable steps tailored to the Indian audience (e.g., regional trends, Hinglish optimization, Desi viral patterns).
    
    Return the roadmap as a JSON array of objects with:
    - id: string (unique)
    - title: string (short, punchy)
    - description: string (detailed actionable advice)
    - order: integer (1-5)
  `;

  try {
    const response = await ai.models.generateContent({
      model: model,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              title: { type: Type.STRING },
              description: { type: Type.STRING },
              order: { type: Type.INTEGER }
            },
            required: ["id", "title", "description", "order"]
          }
        }
      }
    });
    return JSON.parse(response.text || "[]");
  } catch (error) {
    console.error("Error generating roadmap:", error);
    throw error;
  }
}

// --- Caching for SEO and Keywords ---
const seoCache: Record<string, { data: any, timestamp: number }> = {};
const keywordCache: Record<string, { data: any, timestamp: number }> = {};

export async function analyzeSEO(
  platform: 'youtube' | 'instagram', 
  url: string, 
  contentType: 'channel' | 'video',
  filters: {
    niche: string;
    targetAudience: string;
    region: string;
    culture: string;
    language: string;
    competitorAnalysis?: boolean;
    audienceSentiment?: boolean;
  }
) {
  const cacheKey = `${platform}-${url}-${contentType}-${JSON.stringify(filters)}`;
  const now = Date.now();
  if (seoCache[cacheKey] && (now - seoCache[cacheKey].timestamp < CACHE_DURATION)) {
    return seoCache[cacheKey].data;
  }

  const model = "gemini-3.1-pro-preview";
  const contentTypeLabel = platform === 'youtube' 
    ? (contentType === 'channel' ? 'Channel' : 'Video') 
    : (contentType === 'channel' ? 'Profile' : 'Post');

  const prompt = `
    You are a world-class SEO expert for ${platform}, specializing in the Indian market.
    Analyze the following ${platform} ${contentTypeLabel} URL and provide a hyperactive, focused SEO optimization report.
    
    Context Filters:
    - Niche: ${filters.niche}
    - Target Viewers: ${filters.targetAudience}
    - Geographic Area: ${filters.region}
    - Primary Language: ${filters.language}
    - Cultural Context: ${filters.culture}
    ${filters.competitorAnalysis ? '- Include detailed Competitor Analysis for this niche and region.' : ''}
    ${filters.audienceSentiment ? '- Include Audience Sentiment Analysis based on typical viewer behavior in this niche/region.' : ''}
    
    URL: ${url}
    
    Special Instructions for India:
    1. Consider regional trends (e.g., T-Series, Desi humor, regional cinema, local festivals).
    2. Optimize for the specified language (e.g., Hindi, Hinglish, Tamil, etc.).
    3. Suggest keywords that are popular in the Indian context.
    4. Analyze viral patterns specific to Indian YouTube/Instagram (e.g., family vlogs, tech reviews in Hindi, short-form comedy).
    ${filters.competitorAnalysis ? '5. Identify top Indian competitors in the "${filters.niche}" niche and their successful strategies.' : ''}
    ${filters.audienceSentiment ? '6. Analyze how the Indian audience typically reacts to this type of content (e.g., emotional connection, comment patterns, shareability).' : ''}
    
    Return the analysis as a JSON object with:
    - analysisMarkdown: string (The full Markdown report, tailored specifically to the Indian niche, audience, and region provided. Include specific sections for Competitor Analysis and Audience Sentiment if requested.)
    - score: integer (Overall SEO score 0-100)
    - auditData: object { metadata: int, engagement: int, globalReach: int } (Scores 0-100 for each category)
    - suggestions: array of strings (5 immediate actionable steps based on the filters)
  `;

  try {
    const response = await ai.models.generateContent({
      model: model,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            analysisMarkdown: { type: Type.STRING },
            score: { type: Type.INTEGER },
            auditData: {
              type: Type.OBJECT,
              properties: {
                metadata: { type: Type.INTEGER },
                engagement: { type: Type.INTEGER },
                globalReach: { type: Type.INTEGER }
              },
              required: ["metadata", "engagement", "globalReach"]
            },
            suggestions: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            }
          },
          required: ["analysisMarkdown", "score", "auditData", "suggestions"]
        }
      }
    });
    const data = JSON.parse(response.text || "{}");
    seoCache[cacheKey] = { data, timestamp: now };
    return data;
  } catch (error: any) {
    console.error("Error analyzing SEO:", error);
    if (seoCache[cacheKey]) return seoCache[cacheKey].data;
    throw error;
  }
}

export async function generateSuggestions(platform: 'youtube' | 'instagram', topic: string) {
  const model = "gemini-3.1-pro-preview";
  const prompt = `
    Generate 5 hyper-focused SEO suggestions for a ${platform} content about "${topic}", specifically for the Indian market.
    Consider Indian regional trends, languages, and cultural nuances.
    Each suggestion should be a single actionable sentence.
  `;

  try {
    const response = await ai.models.generateContent({
      model: model,
      contents: prompt,
    });
    return response.text?.split('\n').filter(line => line.trim().length > 0) || [];
  } catch (error) {
    console.error("Error generating suggestions:", error);
    throw error;
  }
}

export async function generateKeywords(niche: string, region: string, language: string) {
  const cacheKey = `${niche}-${region}-${language}`;
  const now = Date.now();
  if (keywordCache[cacheKey] && (now - keywordCache[cacheKey].timestamp < CACHE_DURATION)) {
    return keywordCache[cacheKey].data;
  }

  const model = "gemini-3.1-pro-preview";
  const prompt = `
    You are a world-class SEO keyword researcher specializing in the Indian market.
    Generate 10 highly relevant and trending keywords for YouTube and Instagram based on:
    - Niche: ${niche}
    - Region: ${region}
    - Language: ${language}
    
    For each keyword, provide:
    - term: The keyword or phrase (in the specified language or Hinglish)
    - volume: Estimated search volume (Low, Medium, High, Very High)
    - competition: Competition level (Low, Medium, High)
    - trend: Current trend (Rising, Stable, Declining)
    
    Return the result as a JSON array of objects.
  `;

  try {
    const response = await ai.models.generateContent({
      model: model,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              term: { type: Type.STRING },
              volume: { type: Type.STRING, enum: ["Low", "Medium", "High", "Very High"] },
              competition: { type: Type.STRING, enum: ["Low", "Medium", "High"] },
              trend: { type: Type.STRING, enum: ["Rising", "Stable", "Declining"] }
            },
            required: ["term", "volume", "competition", "trend"]
          }
        }
      }
    });
    const data = JSON.parse(response.text || "[]");
    keywordCache[cacheKey] = { data, timestamp: now };
    return data;
  } catch (error: any) {
    console.error("Error generating keywords:", error);
    if (keywordCache[cacheKey]) return keywordCache[cacheKey].data;
    throw error;
  }
}

export async function analyzeCompetitor(platform: 'youtube' | 'instagram', handle: string, url: string) {
  const model = "gemini-3.1-pro-preview";
  const prompt = `
    You are a world-class competitor analysis expert for ${platform}, specializing in the Indian market.
    Analyze the following ${platform} competitor profile:
    - Handle: ${handle}
    - URL: ${url}
    
    Provide a detailed performance and content strategy audit.
    Consider:
    1. Content themes and frequency.
    2. Engagement patterns (comments, shares, likes).
    3. SEO strategy (keywords, hashtags, titles, descriptions).
    4. Viral potential and unique selling points.
    5. Specific strategies used for the Indian audience (regional trends, language, culture).
    
    Return the analysis as a JSON object with:
    - analysisMarkdown: string (The full Markdown report)
    - strategyInsights: array of strings (5 key strategy takeaways)
    - performanceScore: integer (Overall performance score 0-100)
  `;

  try {
    const response = await ai.models.generateContent({
      model: model,
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            analysisMarkdown: { type: Type.STRING },
            strategyInsights: { 
              type: Type.ARRAY,
              items: { type: Type.STRING }
            },
            performanceScore: { type: Type.INTEGER }
          },
          required: ["analysisMarkdown", "strategyInsights", "performanceScore"]
        }
      }
    });
    return JSON.parse(response.text || "{}");
  } catch (error) {
    console.error("Error analyzing competitor:", error);
    throw error;
  }
}

export async function analyzeCompetitorContent(platform: 'youtube' | 'instagram', handle: string, profileUrl: string, contentUrl: string) {
  const model = "gemini-3.1-pro-preview";
  const prompt = `
    You are a world-class content strategist and competitor analysis expert for ${platform}, specializing in the Indian market.
    
    Analyze this specific piece of content from a competitor:
    - Competitor Handle: ${handle}
    - Competitor Profile: ${profileUrl}
    - Specific Content URL: ${contentUrl}
    
    Your task is to:
    1. Analyze the specific content's performance, hooks, SEO, and engagement strategy.
    2. Compare this specific content's performance/strategy against the competitor's overall profile metrics and general strategy.
    3. Identify specific content optimization opportunities for a creator in the same niche to outperform this specific piece of content.
    4. Consider Indian regional trends, language (Hinglish/Hindi/Regional), and cultural nuances.
    
    Return the analysis as a JSON object with:
    - contentAnalysisMarkdown: string (The full Markdown report comparing the content to the profile)
    - optimizationSuggestions: array of strings (5 specific actionable steps to outperform this content)
    - contentPerformanceScore: integer (Performance score for this specific content 0-100)
  `;

  try {
    const response = await ai.models.generateContent({
      model: model,
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            contentAnalysisMarkdown: { type: Type.STRING },
            optimizationSuggestions: { 
              type: Type.ARRAY,
              items: { type: Type.STRING }
            },
            contentPerformanceScore: { type: Type.INTEGER }
          },
          required: ["contentAnalysisMarkdown", "optimizationSuggestions", "contentPerformanceScore"]
        }
      }
    });
    return JSON.parse(response.text || "{}");
  } catch (error) {
    console.error("Error analyzing competitor content:", error);
    throw error;
  }
}
// --- Caching for Trends ---
const trendsCache: Record<string, { data: any, timestamp: number }> = {};
const CACHE_DURATION = 1000 * 60 * 30; // 30 minutes

export async function getRegionalTrends(niche: string) {
  const now = Date.now();
  if (trendsCache[niche] && (now - trendsCache[niche].timestamp < CACHE_DURATION)) {
    return trendsCache[niche].data;
  }

  const model = "gemini-3.1-pro-preview";
  const prompt = `
    You are a world-class SEO trend analyst specializing in the Indian market.
    Identify the top-trending topics and keywords for the "${niche}" niche across 4 Indian regions: North, South, East, and West.
    
    For each region, provide:
    - region: The region name (North, South, East, West)
    - topics: A list of 3-5 trending topics
    - keywords: A list of 5-8 trending keywords
    - interestScore: A numeric score (0-100) representing the current interest level in this niche for this region.
    
    Return the result as a JSON array of objects.
  `;

  try {
    const response = await ai.models.generateContent({
      model: model,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              region: { type: Type.STRING },
              topics: { type: Type.ARRAY, items: { type: Type.STRING } },
              keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
              interestScore: { type: Type.INTEGER }
            },
            required: ["region", "topics", "keywords", "interestScore"]
          }
        }
      }
    });
    
    const data = JSON.parse(response.text || "[]");
    trendsCache[niche] = { data, timestamp: now };
    return data;
  } catch (error: any) {
    console.error("Error fetching regional trends:", error);
    
    // If we have cached data (even if expired), return it as fallback on error
    if (trendsCache[niche]) {
      console.warn("Returning expired cache due to API error");
      return trendsCache[niche].data;
    }

    // Check for 429 specifically
    if (error?.message?.includes('429') || error?.status === 'RESOURCE_EXHAUSTED') {
      throw new Error("QUOTA_EXCEEDED");
    }
    
    throw error;
  }
}
