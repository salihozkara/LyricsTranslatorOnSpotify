const catalog = require("../src/_locales/en/messages.json");
globalThis.chrome = {
  i18n: {
    getMessage(key, values = []) {
      const { message, placeholders } = catalog[key];
      return message.replace(/\$(\w+)\$/g, (_, name) =>
        values[Number(placeholders[name].content.slice(1)) - 1]);
    },
  },
};
