// Which posters the ad landing pages show. Edit this file to change a tab, a
// gift set or a ?c= collection; the pages rebuild from it.
//
// Every group: { first, cats, words, not }
//   first: poster names (English, as in the sheet), shown first in this order
//   cats:  then the active posters of these sheet categories…
//   words: …whose English name matches this pattern (omit: the whole category)
//   not:   never these names
// A group with fewer posters than it needs is hidden, never padded.

/** Never shown on an ad page: swear words, toilet humour (ad platforms reject them). */
export const AVOID = /f\*ck|shit|pooping|focus – follow the plan|be exceptional – leclerc/i;

const SPORT_NOT_FOOTBALL = /verstappen|calm mind/i;

export const GROUPS = {
  // ---- Themes: ?c= collections (/lp/fan), gift tabs and sets (/lp/gift) ----
  football: {
    first: ['The Greatest of All Time', 'Barça – One Love, One Life, One Club', 'CR7 – Watch Your Step', 'Messi – Argentina 10', 'Real Madrid – Starry Night', 'Kaká – Red Field', 'Messi – The GOAT Shadow', 'Raphinha – Barça Starry Night', 'World Cup – Starry Night', 'Neymar Jr – Clouds'],
    cats: ['Sport'], not: SPORT_NOT_FOOTBALL,
  },
  f1: {
    first: ['Ferrari SF-24 – F1 2024', 'Red Bull RB20 – F1 2024', 'Mercedes W15 – F1 2024', 'Ferrari F1', 'Williams FW46 – F1 2024', 'Aston Martin AMR24 – F1 2024', 'Fast Like F1', 'Just Start – Leclerc'],
    cats: ['Voitures', 'Sport', 'Motivation'], words: /\bF1\b|leclerc|verstappen/i,
  },
  cars: {
    first: ['Ferrari SF-24 – F1 2024', 'Porsche 911 – Red Forest', 'BMW M4 – Race Edition', 'Red Bull RB20 – F1 2024', 'Toyota Supra MK4', 'Porsche 911 – 1990', 'Mercedes W140', 'Ford Mustang Shelby – Black & White'],
    cats: ['Voitures'],
  },
  series: {
    first: ['Peaky Blinders', 'The Professor – Money Heist', 'Prison Break – Collage', 'The Sopranos', 'Legends of the Series', 'The Boys', 'Thomas Shelby – Peaky Blinders', 'Dragon & Queen – Snow', 'The Lab'],
    cats: ['Pop Culture'], words: /peaky|shelby|money heist|professor|prison break|sopranos|the boys|legends|the lab|flat caps|dragon & queen|yellow suits/i,
  },
  anime: {
    first: ['Itachi Uchiha', 'Luffy Gear 5', 'Attack on Titan', 'Roronoa Zoro', 'Vagabond', 'Spirited Away – Studio Ghibli', 'One Piece', 'Levi – Manga Panels', 'Monkey D. Luffy'],
    cats: ['Anime'],
  },
  motivation: {
    first: ['Stay Hard', 'Discipline – Statue', 'No Risk, No Story', 'Born to Win', 'Breaking News', 'But Why?', 'Trust Your Vision', 'Prove Them Wrong', 'Hustle'],
    cats: ['Motivation'],
  },

  // ---- Who the gift is for (/lp/gift tabs) ----
  her: {
    first: ['Mon Chéri', 'Ciao Bella', 'Lucky Me', 'Cherries', 'Beauty Comes From Inside', 'Pink Starry Night', 'Amour – Evil Eye', 'Girl & Swan – Pink Sky'],
    cats: ['Girls'],
  },
  him: {
    first: ['The Godfather', 'Stay Hard', 'Interstellar', 'Red Dead Redemption II', 'Thomas Shelby – Peaky Blinders', 'Discipline – Statue', 'Ghost of Tsushima', 'Starboy – The Weeknd'],
    cats: ['Pop Culture', 'Motivation'],
  },
  couple: {
    first: ['Cat Couple – Pink Starry Night', 'More Amore Por Favor', 'Amore', 'Cat Kisses – Pink Starry Night', 'Bonjour Mon Amour', 'Amour – Evil Eye', 'Mon Chéri', 'All You Need Is Love and a Cat'],
    cats: ['Girls', 'Humour'], words: /amore|amour|couple|kisses|all you need is love/i,
  },
  // Appears by itself once the catalog holds three game posters.
  gamer: {
    first: ['Ghost of Tsushima', 'Red Dead Redemption II'],
    cats: ['Pop Culture'], words: /tsushima|red dead|\bgta\b|god of war|elden ring|assassin|minecraft|zelda|fifa/i,
  },
};

// /lp/gift: tabs and gift sets, in order.
export const GIFT_TABS = ['her', 'him', 'couple', 'football', 'cars'];
export const GIFT_SETS = ['couple', 'gamer', 'football', 'anime'];
// /lp/fan: ?c= values. Other spellings lead to the same collection.
export const FAN = ['football', 'f1', 'series', 'anime', 'motivation'];
export const FAN_ALIAS = { foot: 'football', soccer: 'football', formula1: 'f1', serie: 'series', tv: 'series', manga: 'anime', gym: 'motivation' };
