// The texts the starting designs of "Make it yours" come with, in the page's
// language (Arabic: Darija, like the shop). They also tell the last step that an example was left.
export const WORDS = {
  story: { fr: 'Notre histoire', en: 'Our story', ar: 'حكايتنا' },
  since: { fr: 'depuis 2021 ❤️', en: 'since 2021 ❤️', ar: 'من 2021 ❤️' },
  love: { fr: 'Mon amour,', en: 'My love,', ar: 'حبيبي،' },
  letter: { fr: 'Merci pour chaque instant.\nAvec toi, tout est plus beau.', en: 'Thank you for every moment.\nEverything is better with you.', ar: 'شكرا على كل لحظة.\nمعاك كلشي زوين.' },
  you: { fr: 'Toi & moi', en: 'You & me', ar: 'أنا وياك' },
  forever: { fr: 'pour toujours', en: 'always and forever', ar: 'ديما' },
  birthday: { fr: 'Joyeux anniversaire', en: 'Happy birthday', ar: 'عيد ميلاد سعيد' },
  wish: { fr: 'On t’aime fort 🎂', en: 'We love you so much 🎂', ar: 'كنبغيوك بزاف 🎂' },
  year: { fr: 'Notre année 2026', en: 'Our year 2026', ar: 'عامنا 2026' },
  family: { fr: 'Ma famille', en: 'My family', ar: 'العائلة ديالي' },
  tiny: { fr: 'Les petits moments sont les plus grands.', en: 'The little moments are the big ones.', ar: 'اللحظات الصغار هما الكبار.' },
  friends: { fr: 'Amis pour la vie', en: 'Friends for life', ar: 'صحاب العمر' },
  best: { fr: 'les meilleurs souvenirs', en: 'the best memories', ar: 'أحسن الذكريات' },
  scene: { fr: 'Nos plus\nbelles scènes', en: 'Our best\nscenes', ar: 'أحسن لقطات\nديالنا' },
  cut: { fr: 'scène 1, prise 2', en: 'scene 1, take 2', ar: 'اللقطة الأولى' },
};
const OLD = ['Merci pour chaque instant.', 'Thank you for every moment.', 'شكرا على كل لحظة.', 'Pour toujours', 'Always and forever', 'ديما']; // before the starting designs
export const START_TEXTS = new Set([...Object.values(WORDS).flatMap((w) => Object.values(w)), ...OLD]);
