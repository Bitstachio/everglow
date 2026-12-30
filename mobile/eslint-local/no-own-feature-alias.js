"use strict";

const path = require("path");

const FEATURES_DIR = path.join(__dirname, "..", "features");

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description: "Import files of the same feature relatively, so that `@/features/*` always means another feature",
    },
    schema: [],
    messages: {
      ownFeatureAlias: 'Use a relative import (e.g. "../types") for files inside features/{{feature}}.',
    },
  },
  create(context) {
    const [feature, ...rest] = path.relative(FEATURES_DIR, context.filename).split(path.sep);
    if (feature === ".." || rest.length === 0) return {};

    const alias = `@/features/${feature}`;
    const check = ({ source }) => {
      if (source && (source.value === alias || source.value.startsWith(`${alias}/`))) {
        context.report({ node: source, messageId: "ownFeatureAlias", data: { feature } });
      }
    };

    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
    };
  },
};
