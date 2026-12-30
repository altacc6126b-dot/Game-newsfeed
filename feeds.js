// News sources for the daily feed.
// kind: "news" or "deal". topic is the main group the source belongs to.
module.exports = [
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
