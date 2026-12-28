// The native picker is not drawn. A scenario picks a day with __preview.pickDay("2026-09-20").
module.exports = {
  __esModule: true,
  DateTimePickerAndroid: {},
  default: ({ onChange }) => {
    if (globalThis.__preview) {
      globalThis.__preview.pickDay = (day) => onChange({ type: "set" }, new Date(`${day}T12:00:00`));
    }
    return null;
  },
};
