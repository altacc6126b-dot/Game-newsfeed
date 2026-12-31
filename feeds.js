// News sources for the two feeds.
// kind: "news" or "deal". topic is the main group the source belongs to.
// aiOnly: keep only stories that talk about AI (used for general tech feeds).

// Gaming feed (unchanged).
const gameFeeds = [
  // Anime style games and JRPG
  { name: "Gematsu", url: "https://www.gematsu.com/feed", kind: "news", topic: "jrpg" },
  { name: "RPGamer", url: "https://rpgamer.com/feed/", kind: "news", topic: "jrpg" },
  { name: "RPG Site", url: "https://www.rpgsite.net/feed", kind: "news", topic: "jrpg" },
  { name: "RPGFan", url: "https://www.rpgfan.com/feed/", kind: "news", topic: "jrpg" },
  { name: "Niche Gamer", url: "https://nichegamer.com/feed/", kind: "news", topic: "jrpg" },

  // Pokemon
  { name: "Pokemon Database", url: "https://www.pokemondb.net/news/feed", kind: "news", topic: "pokemon" },
  { name: "Pokemon Blog", url: "https://pokemonblog.com/feed/", kind: "news", topic: "pokemon" },

  // Trending games across all genres
  { name: "IGN", url: "https://feeds.feedburner.com/ign/games-all", kind: "news", topic: "trending" },
  { name: "GameSpot", url: "https://www.gamespot.com/feeds/mashup/", kind: "news", topic: "trending" },
  { name: "Eurogamer", url: "https://www.eurogamer.net/feed", kind: "news", topic: "trending" },
  { name: "Nintendo Everything", url: "https://www.nintendoeverything.com/feed/", kind: "news", topic: "trending" },
  { name: "Nintendo World Report", url: "https://www.nintendoworldreport.com/rss", kind: "news", topic: "trending" },
  { name: "VGC", url: "https://www.videogameschronicle.com/feed/", kind: "news", topic: "trending" },

  // Deals and discounts (Steam Deck / Windows and mobile friendly stores)
  { name: "Steam Deals", url: "https://game-deals.app/rss/discounts/steam", kind: "deal", topic: "deals" },
  { name: "GOG Deals", url: "https://game-deals.app/rss/discounts/gog", kind: "deal", topic: "deals" },
  { name: "Free Games", url: "https://game-deals.app/rss/free", kind: "deal", topic: "deals" },
  { name: "GamerPower Giveaways", url: "https://gamerpower.com/rss/games", kind: "deal", topic: "deals" },
  { name: "GG.deals Freebies", url: "https://gg.deals/us/news/freebies/feed/", kind: "deal", topic: "deals" }
];

// AI feed: cheap and strong models, pricing and deals, coding agents and
// harnesses for beginners, Android and web app tools, and AI promotions.
// topic is one of: cheap, pricing, agents, apps.
const aiFeeds = [
  // Cheap and strong models
  { name: "Hugging Face Blog", url: "https://huggingface.co/blog/feed.xml", kind: "news", topic: "cheap" },
  { name: "The Decoder", url: "https://the-decoder.com/feed/", kind: "news", topic: "cheap", aiOnly: true },
  { name: "OpenAI News", url: "https://openai.com/news/rss.xml", kind: "news", topic: "cheap" },
  { name: "Google AI Blog", url: "https://blog.google/technology/ai/rss/", kind: "news", topic: "cheap" },
  { name: "The Rundown AI", url: "https://www.therundown.ai/feed", kind: "news", topic: "cheap", aiOnly: true },
  { name: "Ars Technica AI", url: "https://arstechnica.com/ai/feed/", kind: "news", topic: "cheap" },
  { name: "The Register AI/ML", url: "https://www.theregister.com/software/ai_ml/headlines.atom", kind: "news", topic: "cheap" },
  { name: "TechCrunch AI", url: "https://feeds.feedburner.com/TechCrunch/AI", kind: "news", topic: "cheap", aiOnly: true },
  { name: "The Verge AI", url: "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml", kind: "news", topic: "cheap", aiOnly: true },
  { name: "MarkTechPost", url: "https://www.marktechpost.com/feed/", kind: "news", topic: "cheap", aiOnly: true },
  { name: "Unite.AI", url: "https://www.unite.ai/feed/", kind: "news", topic: "cheap", aiOnly: true },
  { name: "SiliconANGLE AI", url: "https://siliconangle.com/category/ai/feed/", kind: "news", topic: "cheap", aiOnly: true },

  // Pricing, deals and promotions
  { name: "Vercel Blog", url: "https://vercel.com/blog/rss.xml", kind: "news", topic: "pricing", aiOnly: true },
  { name: "Vercel Changelog", url: "https://vercel.com/changelog/rss.xml", kind: "news", topic: "pricing", aiOnly: true },
  { name: "Freebuff Blog", url: "https://www.freebuff.com/blog/rss.xml", kind: "news", topic: "pricing" },
  { name: "Slickdeals AI deals", url: "https://www.slickdeals.net/newsearch.php?rss=1&q=ai", kind: "deal", topic: "pricing", aiOnly: true },

  // Coding agents and harnesses
  { name: "Simon Willison's Weblog", url: "https://simonwillison.net/atom/everything/", kind: "news", topic: "agents", aiOnly: true },
  { name: "GitHub Blog AI & ML", url: "https://github.blog/ai-and-ml/feed/", kind: "news", topic: "agents" },
  { name: "GitHub Changelog", url: "https://github.blog/changelog/feed/", kind: "news", topic: "agents", aiOnly: true },
  { name: "Zed Blog", url: "https://zed.dev/blog.rss", kind: "news", topic: "agents", aiOnly: true },
  { name: "Latent Space", url: "https://www.latent.space/feed", kind: "news", topic: "agents", aiOnly: true },
  { name: "JetBrains AI Blog", url: "https://blog.jetbrains.com/ai/feed/", kind: "news", topic: "agents" },
  { name: "InfoQ AI/ML", url: "https://feed.infoq.com/ai-ml-data-eng/", kind: "news", topic: "agents", aiOnly: true },
  { name: "The New Stack AI", url: "https://thenewstack.io/category/ai/feed/", kind: "news", topic: "agents", aiOnly: true },

  // Android apps, web apps and beginner friendly tools
  { name: "Android Authority", url: "https://www.androidauthority.com/feed/", kind: "news", topic: "apps", aiOnly: true },
  { name: "9to5Google", url: "https://9to5google.com/feed/", kind: "news", topic: "apps", aiOnly: true }
];

module.exports = { gameFeeds, aiFeeds };
