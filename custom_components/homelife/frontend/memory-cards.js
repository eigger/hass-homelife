// The cards of the memory book, in the order they are shown. The events behind each card
// and the wallpaper rewards live in ../memory_book.py; the names must match.
export const CARD_GROUPS = [
  { id: "days", cards: [
    ["kimjang", "🥬"], ["birthday_soup", "🥣"], ["birthday_cake", "🎂"], ["dol", "🎏"], ["seollal", "🧧"], ["chuseok", "🌕"],
    ["yutnori", "🎲"], ["tree_trim", "🎄"], ["gifts", "🎁"], ["snowman", "⛄"],
  ] },
  { id: "seasons", cards: [
    ["pyeongsang", "🍉"], ["ondol", "🍊"], ["fireplace", "🔥"], ["azalea", "🌸"], ["hammock", "🌳"], ["tent", "🏕️"], ["frame", "🖼️"],
  ] },
  { id: "together", cards: [
    ["greeting", "👋"], ["best_friends", "🤝"], ["habit", "🔁"], ["present", "💝"], ["lesson", "🎓"], ["dream", "🌟"], ["wish", "🙏"],
    ["newcomer", "🏠"],
  ] },
  { id: "making", cards: [
    ["artwork", "🎨"], ["picture_book", "📖"], ["recital", "🎻"], ["new_skill", "✨"], ["harvest", "🌱"], ["cooking", "🍳"],
    ["meal", "🍚"], ["new_kimchi", "🥢"],
  ] },
  { id: "sights", cards: [
    ["first_snow", "❄️"], ["rain_window", "🌧️"], ["tropical_night", "🌡️"], ["music", "🎵"], ["bird", "🐦"], ["fledge", "🐣"],
    ["rainbow", "🌈"], ["stray", "🐈"], ["parcel", "📦"], ["note", "📄"], ["ball", "⚽"], ["library", "📚"],
  ] },
];
export const CARD_COUNT = CARD_GROUPS.reduce((total, group) => total + group.cards.length, 0);
export const CARD_BADGE_GRID = { cols: 9, rows: 5 };
export const CARD_BADGE_INDEX = Object.fromEntries(
  CARD_GROUPS.flatMap((group) => group.cards.map(([id]) => id)).map((id, index) => [id, index]),
);
