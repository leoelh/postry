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
  // Used with the customer's own photo: two game posters are enough.
  gamer: {
    first: ['Ghost of Tsushima', 'Red Dead Redemption II'],
    cats: ['Pop Culture'], words: /tsushima|red dead|\bgta\b|god of war|elden ring|assassin|minecraft|zelda|fifa/i,
  },
  // ---- More pack themes ----
  pink: {
    first: ['Pink Vinyl', 'Ciao Bella', 'Lucky Me', 'Mon Chéri', 'Pink Starry Night', 'Cherries', 'Pink Leopard', 'Bubblegum Girl', 'More Amore Por Favor', 'Love Yourself First'],
    cats: ['Girls'],
  },
  cats: {
    first: ['Coffee Cat', 'Starry Night Cat', 'Hypnotic Cat', 'The Creation of Cat', 'Cat and the Moon', 'Tuxedo & Cat', 'Funny Cat'],
    cats: ['Art', 'Humour', 'Girls'], words: /\bcats?\b/i,
  },
  music: {
    first: ['Stormy – OMEGA', 'Inkonnu', 'Starboy – The Weeknd', 'Take Care – Drake', '27 – EGT', 'DAMN. – Kendrick Lamar', 'The Beatles', 'Thriller – Michael Jackson', 'Travis Scott – Cactus Jack', 'Trône – Booba'],
    cats: ['Musique'],
  },
  // The rappers of the "Musique" category (/lp/pour-lui).
  rap: {
    first: ['Stormy – OMEGA', 'Inkonnu', '27 – EGT', 'Take Care – Drake', 'DAMN. – Kendrick Lamar', 'Travis Scott – Cactus Jack', 'Trône – Booba', '7ari – Omerta', 'Gala – L’Morphine', 'Snor'],
    cats: ['Musique'], not: /lana del rey|beatles|tayc|taylor swift|bieber|tame impala|weeknd|manal|michael jackson/i,
  },
  // Soft ones, next to the family gifts (/lp/maman).
  maman: {
    first: ['Hibiscus Flower', 'Coffee & Books', 'Capri, Italy', 'Morocco – Vintage', 'Torii & Cherry Blossom', 'Beauty Comes From Inside'],
    cats: ['Art'], words: /flower|blossom|coffee|hibiscus/i,
  },
  // A bit of everything, for anyone (/lp/cadeau).
  gift: {
    first: ['Coffee & Books', 'Porsche 911 – Red Forest', 'Starry Night Cat', 'Ciao Bella', 'Stay Hard', 'Itachi Uchiha', 'Hibiscus Flower', 'Capri, Italy', 'The Greatest of All Time', 'The Godfather'],
    cats: ['Art'],
  },
  dark: {
    first: ['The Wandering Samurai', 'Knight in the Flowers', 'Wolf Among Sheep', 'Reaching Hands', 'The Thinker'],
    cats: ['Art'], words: /samurai|knight|wolf|dark|night|skull|raven/i,
  },
  art: {
    first: ['Girl with a Pearl Earring – Geometric', 'Red Shapes', 'Line Faces', 'Hibiscus Flower', 'Reaching Hands', 'The Thinker', 'Capri, Italy', 'Koi Fish – Sun & Moon'],
    cats: ['Art'],
  },
};

// /lp/gift: tabs, in order.
export const GIFT_TABS = ['her', 'him', 'couple', 'football', 'cars'];

// Themes a customer can start a pack from (the builder on every ad page).
export const THEMES = ['football', 'couple', 'anime', 'f1', 'cars', 'series', 'music', 'pink', 'cats', 'motivation', 'art'];

// Ready packs: every picture can be changed by the customer.
//   n:     frames (1, 2, 3, 4, 6 or 9)
//   mode:  'a4', 'a3' or 'mix' (one big A3 and the rest in A4: 3, 6 or 9 frames)
//   own:   frames left empty for the customer's own photos, first in the pack
//   group: where the other posters come from (GROUPS); none = all their own photos
// Names: common.pk.packs in src/i18n/lp.*.json. A pack its group cannot fill is hidden.
export const PACKS = {
  dark: { n: 3, mode: 'a4', own: 0, group: 'dark' },
  duo: { n: 3, mode: 'mix', own: 1, group: 'couple' },
  family: { n: 4, mode: 'a4', own: 4 },
  memories: { n: 6, mode: 'mix', own: 6 },
  football: { n: 3, mode: 'mix', own: 0, group: 'football' },
  fanme: { n: 4, mode: 'a4', own: 1, group: 'football' },
  pink: { n: 6, mode: 'a4', own: 0, group: 'pink' },
  anime: { n: 6, mode: 'mix', own: 0, group: 'anime' },
  cars: { n: 3, mode: 'a3', own: 0, group: 'cars' },
  series: { n: 4, mode: 'a4', own: 0, group: 'series' },
  music: { n: 9, mode: 'a4', own: 0, group: 'music' },
  cats: { n: 3, mode: 'a4', own: 0, group: 'cats' },
  gamer: { n: 3, mode: 'mix', own: 1, group: 'gamer' },
  motivation: { n: 2, mode: 'a3', own: 0, group: 'motivation' },
};
// Which packs each page shows, in order. shop: the Packs page.
export const PAGE_PACKS = {
  shop: ['dark', 'duo', 'football', 'family', 'pink', 'cars', 'anime', 'memories', 'series', 'music', 'fanme', 'cats', 'gamer', 'motivation'],
  gift: ['duo', 'family', 'football', 'pink', 'cars', 'anime', 'cats', 'music'],
  fan: ['football', 'fanme', 'anime', 'cars', 'series', 'music', 'gamer', 'motivation'],
  pack: ['football', 'duo', 'pink', 'memories', 'music', 'anime', 'cars', 'series'],
};
// /lp/fan: ?c= values. Other spellings lead to the same collection.
export const FAN = ['football', 'f1', 'series', 'anime', 'motivation'];
export const FAN_ALIAS = { foot: 'football', soccer: 'football', formula1: 'f1', serie: 'series', tv: 'series', manga: 'anime', gym: 'motivation' };
