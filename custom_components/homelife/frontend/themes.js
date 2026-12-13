// Theme art does not own the room grid, doors, light positions or bindings.
const DEFAULT_THEME = "korean-apartment";
const image = (theme, file) =>
  new URL(`./themes/${theme}/${file}.webp`, import.meta.url).href;

const korean = (file) => image(DEFAULT_THEME, file);

const themes = {
  [DEFAULT_THEME]: {
    id: DEFAULT_THEME,
    bedroomViews: {
      close: korean("bedroom-close"),
      overview: korean("bedroom-overhead"),
    },
    rooms: {
      bedroom: korean("bedroom-overhead"),
      kitchen: korean("kitchen"),
      living: korean("living"),
      bathroom: korean("bathroom"),
    },
    wall: "#76442d",
    trim: "#bf824e",
    floor: "#b57c4d",
    accent: "#ffe0a0",
  },
};

export function themeFor(id) {
  return themes[id] ?? themes[DEFAULT_THEME];
}
